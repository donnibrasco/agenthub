import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { NeuroDatabase } from './db.ts';
import { DeviceHub } from './devices.ts';
import { workspaceActions, workspaceRoute } from './workspaceActions.ts';

// Update with the CLI's own updater, and never leave "Update" showing after an update that worked.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connector-update-'));
const bin = path.join(dir, 'bin');
fs.mkdirSync(bin);
const claudeVersion = path.join(dir, 'claude-version');
const claudeLogin = path.join(dir, 'claude-login');
fs.writeFileSync(claudeVersion, '2.1.0');
// Like a native install: `claude update` updates it; npm installing a second copy would change nothing.
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
case "$1" in
  --version) echo "$(cat ${claudeVersion}) (Claude Code)"; exit 0;;
  update) echo 2.2.0 > ${claudeVersion}; exit 0;;
  auth) case "$2" in
    status) [ -e ${claudeLogin} ] && { echo '{"loggedIn":true}'; exit 0; }; echo '{"loggedIn":false}'; exit 1;;
    login) touch ${claudeLogin}; exit 0;;
  esac;;
esac
exit 1
`, { mode: 0o755 });
// Codex is shadowed by another copy: npm "installs" fine but the version stays.
fs.writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\ncase "$1" in --version) echo "codex-cli 1.0.0";; login) echo "Logged in using ChatGPT";; esac\n', { mode: 0o755 });
fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh
case "$1" in view) case "$2" in @openai/codex) echo 1.1.0;; *) echo 2.2.0;; esac;; install) echo "$*" >> ${dir}/npm.log;; *) echo 10.0.0;; esac
exit 0
`, { mode: 0o755 });
fs.mkdirSync(path.join(dir, 'claude-config'));
fs.writeFileSync(path.join(dir, 'claude-config', '.credentials.json'), '{}');
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'claude-config');
process.env.AGENTHUB_LOCAL_PORTS = '1';

test('Claude Code can sign in, add, edit, update, remove and re-add an agent through HTTP', { timeout: 60_000 }, async () => {
  const db = new NeuroDatabase(':memory:');
  const hub = new DeviceHub(db);
  const workspace = workspaceActions(db, 'test-workspace', hub);
  const app = express();
  app.use(express.json());
  hub.registerRoutes(app);
  app.post('/api/models', workspaceRoute(req => workspace.createModel(req.body), 201));
  app.patch('/api/models/:id', workspaceRoute(req => workspace.updateModel(req.params.id, req.body)));
  app.delete('/api/models/:id', workspaceRoute(req => workspace.disconnectModel(req.params.id)));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { startConnector } = await import('../connector/agenthub-connector.mjs');
  const { deviceId, key } = hub.pair();
  const connector = startConnector({
    server: base, key,
    interactive: (job: { cmd: string; args: string[] }) => new Promise(resolve => {
      spawn(job.cmd, job.args, { stdio: 'ignore' }).on('close', code => resolve(code));
    }),
  });
  try {
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 300 && !check(); i++) await new Promise(r => setTimeout(r, 100));
      assert.ok(check(), 'timed out');
    };
    await until(() => Boolean(hub.get(deviceId)?.report.harnesses?.claude));
    assert.equal(hub.get(deviceId)!.report.harnesses!.claude!.latest, '2.2.0');
    assert.equal(hub.get(deviceId)!.report.harnesses!.claude!.signedIn, false, 'a stale credentials file does not override auth status');

    const request = (route: string, method: string, body?: object) => fetch(`${base}${route}`, {
      method, headers: body && { 'content-type': 'application/json' }, body: body && JSON.stringify(body),
    });
    const act = (harness: string, action = 'update') => request(`/api/devices/${deviceId}/actions`, 'POST', { action, harness });
    const payload = { provider: 'Claude Code', name: 'Claude', modelId: 'default', endpointUrl: `claude-code://${deviceId}` };
    const add = () => request('/api/models', 'POST', payload);
    assert.equal((await add()).status, 409);
    assert.equal((await act('claude', 'login')).status, 202);
    await until(() => hub.get(deviceId)!.actions.claude?.status !== 'running');
    assert.equal(hub.get(deviceId)!.actions.claude?.status, 'done');
    assert.equal(hub.get(deviceId)!.report.harnesses!.claude!.signedIn, true);
    assert.deepEqual(db.listModels(), [], 'sign-in alone does not add an agent');

    const [created, retry] = await Promise.all([add(), add()]);
    assert.equal(created.status, 201);
    assert.equal(retry.status, 201);
    const { model: agent } = await created.json();
    assert.equal((await retry.json()).model.id, agent.id, 'concurrent add returns the same agent');
    assert.equal(db.listModels().length, 1);
    const edit = await request(`/api/models/${agent.id}`, 'PATCH', { name: 'My Claude', modelId: 'sonnet' });
    assert.equal(edit.status, 200);
    const { model: edited } = await edit.json();
    assert.equal(edited.id, agent.id);
    assert.equal(edited.name, 'My Claude');
    assert.equal(edited.model, 'sonnet');
    assert.equal(edited.endpointUrl, payload.endpointUrl);

    assert.equal((await act('claude')).status, 202);
    await until(() => hub.get(deviceId)!.actions.claude?.status !== 'running');
    const device = hub.get(deviceId)!;
    assert.equal(device.actions.claude!.status, 'done');
    // The report came in before "done", so the page never sees the old version once it's finished.
    assert.equal(device.report.harnesses!.claude!.version, '2.2.0');
    assert.equal(fs.existsSync(path.join(dir, 'npm.log')), false, 'npm was not used for Claude Code');
    assert.equal(db.listModels()[0].model, 'sonnet', 'the CLI update preserves the agent configuration');

    assert.equal((await request(`/api/models/${agent.id}`, 'DELETE')).status, 200);
    await connector.check();
    assert.deepEqual(db.listModels(), [], 'later reports do not restore a removed agent');
    const readded = await add();
    assert.equal(readded.status, 201);
    assert.notEqual((await readded.json()).model.id, agent.id);

    assert.equal((await act('codex')).status, 202);
    await until(() => hub.get(deviceId)!.actions.codex?.status !== 'running');
    const codex = hub.get(deviceId)!.actions.codex!;
    assert.equal(codex.status, 'failed');
    assert.match(codex.error!, /still 1\.0\.0: another copy at .*codex comes first/);
  } finally {
    connector.stop();
    server.close();
    server.closeAllConnections();
    db.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
