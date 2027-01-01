import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverAgents, discoveryKey } from './agentDiscovery';
import type { Device } from './devices';

const ID = 'dev_00000000-0000-4000-8000-000000000001';
const device = (patch: Partial<Device> = {}, report: Device['report'] = {}): Device => ({
  id: ID, name: 'Laptop', platform: 'macOS', connectorVersion: '1.4.0', createdAt: '', lastSeenAt: 'x', online: true, paired: true,
  report: {
    harnesses: { claude: { installed: true, signedIn: true, version: '2.1.0' }, codex: { installed: true, signedIn: false } },
    runtimes: [{ id: 'ollama', name: 'Ollama', port: 11434, models: ['llama3.2', 'qwen3:8b'] }],
    processes: ['claude', 'grok'],
    ...report,
  },
  ...patch,
});

test('finds signed-in CLIs and local models that are not added yet', () => {
  const { found, elsewhere } = discoverAgents([device()], [
    { provider: 'Local model', endpointUrl: `local://${ID}/11434`, model: 'llama3.2' },
  ]);
  assert.deepEqual(found.map(f => f.key), [`${ID}:claude`, `${ID}:local:11434:qwen3:8b`]);
  assert.equal(found[0].running, true);
  assert.deepEqual(elsewhere.map(e => e.key), [`${ID}:grok`]);
});

test('skips agents already added and offline computers', () => {
  assert.equal(discoverAgents([device()], [{ provider: 'Claude Code', endpointUrl: `claude-code://${ID}` }]).found.some(f => f.key.endsWith(':claude')), false);
  assert.deepEqual(discoverAgents([device({ online: false })], []).found, []);
});

test('discoveryKey matches the key of the found agent', () => {
  const { found } = discoverAgents([device()], []);
  assert.equal(discoveryKey({ provider: 'Claude Code', endpointUrl: `claude-code://${ID}` }), found[0].key);
  assert.equal(discoveryKey({ provider: 'Local model', endpointUrl: `local://${ID}/11434`, model: 'qwen3:8b' }), `${ID}:local:11434:qwen3:8b`);
  assert.equal(discoveryKey({ provider: 'Grok', endpointUrl: 'https://api.x.ai/v1' }), null);
});
