#!/usr/bin/env node
// AgentHub Connector — runs Codex and Claude Code jobs for AgentHub on this computer.
//
//   First run:  node agenthub-connector.mjs --server https://your-agenthub --key ahc_…
//   Later:      node agenthub-connector.mjs
//
// The server only sends structured requests (run a job, install, sign in, check). This program
// builds every command itself and only ever starts `codex`, `claude`, or their installers.
// Jobs run read-only in a fresh temporary folder that is deleted afterwards.
// The AgentHub desktop app embeds this same file and calls startConnector().

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const VERSION = '1.4.0';
const IS_WINDOWS = process.platform === 'win32';
const MAX_RUNS = 2;
const PACKAGES = { codex: '@openai/codex', claude: '@anthropic-ai/claude-code' };
const NAMES = { codex: 'Codex', claude: 'Claude Code' };
const CLAUDE_DISALLOWED = 'Bash,BashOutput,KillShell,Edit,MultiEdit,Write,NotebookEdit,Task,SlashCommand';

/** Windows needs the shell to find npm/codex/claude (.cmd files), so quote arguments with spaces. */
export const shellArgs = args => (IS_WINDOWS ? args.map(a => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : args);

function run(cmd, args, timeout = 15_000) {
  const result = spawnSync(cmd, shellArgs(args), { encoding: 'utf8', timeout, shell: IS_WINDOWS, windowsHide: true });
  return { ok: result.status === 0, stdout: result.stdout || '', out: `${result.stdout || ''}${result.stderr || ''}`.trim() };
}

function safeName(name) {
  return path.basename(String(name)).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file';
}

function claudeAuthStatus() {
  const { stdout } = run('claude', ['auth', 'status'], 5000);
  try {
    const status = JSON.parse(stdout);
    if (typeof status?.loggedIn === 'boolean') return status.loggedIn;
  } catch { /* older versions don't have this subcommand */ }
  return undefined;
}

function legacyClaudeSignedIn() {
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.ANTHROPIC_API_KEY) return true;
  if (process.platform === 'darwin' && run('security', ['find-generic-password', '-s', 'Claude Code-credentials'], 5000).ok) return true;
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return fs.existsSync(path.join(configDir, '.credentials.json'));
}

/** Jobs are one-off; drop Claude Code's saved transcript for the temporary folder. */
function removeClaudeTranscript(dir) {
  const projects = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  try {
    for (const entry of fs.readdirSync(projects)) if (entry.includes(path.basename(dir))) fs.rmSync(path.join(projects, entry), { recursive: true, force: true });
  } catch { /* nothing saved */ }
}

/**
 * Connects to AgentHub and handles work until stopped.
 * @param {{ server: string, key: string, client?: string,
 *   log?: (...parts: unknown[]) => void,
 *   onStatus?: (status: { state: 'online' | 'offline' | 'revoked', report?: object, error?: string }) => void,
 *   interactive?: (task: { kind: 'install' | 'update' | 'login', harness: 'codex' | 'claude', cmd: string, args: string[], title: string }) => Promise<number | null> }} options
 */
export function startConnector(options) {
  const server = options.server.replace(/\/+$/, '');
  const log = options.log ?? (() => {});
  // The installer can add the launcher here while this process still has its original PATH.
  const nativeBin = path.join(os.homedir(), '.local', 'bin');
  const pathParts = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  if (!pathParts.includes(nativeBin)) process.env.PATH = [...pathParts, nativeBin].join(path.delimiter);
  let stopped = false;
  let activity = '';
  let hasClaudeAuthCommand = false;
  const running = new Map();
  const latestCache = {};
  // After an update that ran fine but left the version unchanged, the updater knows best (for example
  // Claude Code on its "stable" channel): treat that version as current so Update doesn't come back.
  const upToDate = {};

  async function api(method, route, body) {
    const res = await fetch(`${server}${route}`, {
      method,
      headers: { Authorization: `Bearer ${options.key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      stopped = true;
      options.onStatus?.({ state: 'revoked' });
      throw new Error('AgentHub no longer recognises this computer.');
    }
    return res;
  }

  async function latestVersion(harness) {
    const cached = latestCache[harness];
    if (cached && Date.now() - cached.at < (cached.version ? 6 * 3600_000 : 5 * 60_000)) return cached.version;
    const result = run('npm', ['view', PACKAGES[harness], 'version'], 20_000);
    let version = result.ok ? result.stdout.trim() : undefined;
    if (harness === 'claude' && !version) {
      // The native install can be present without npm on the computer.
      version = await fetch('https://registry.npmjs.org/@anthropic-ai%2fclaude-code/latest', { signal: AbortSignal.timeout(5000) })
        .then(async response => response.ok ? (await response.json()).version : undefined).catch(() => undefined);
    }
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) version = undefined;
    latestCache[harness] = { version, at: Date.now() };
    return version;
  }

  async function detect() {
    const [codexLatest, claudeLatest] = await Promise.all([latestVersion('codex'), latestVersion('claude')]);
    const harnesses = {};
    const codex = run('codex', ['--version']);
    const codexLogin = codex.ok ? run('codex', ['login', 'status']).out : '';
    harnesses.codex = codex.ok
      ? { installed: true, version: codex.out.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0], signedIn: /logged in/i.test(codexLogin) && !/not logged in/i.test(codexLogin), latest: codexLatest }
      : { installed: false, latest: codexLatest };
    const claude = run('claude', ['--version']);
    const claudeAuth = claude.ok ? claudeAuthStatus() : undefined;
    hasClaudeAuthCommand = claudeAuth !== undefined;
    harnesses.claude = claude.ok
      ? { installed: true, version: claude.out.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0], signedIn: claudeAuth ?? legacyClaudeSignedIn(), latest: claudeLatest }
      : { installed: false, latest: claudeLatest };
    for (const [id, h] of Object.entries(harnesses)) {
      const checked = upToDate[id];
      if (checked && h.version === checked.installed && h.latest === checked.available) h.latest = h.version;
    }
    const platform = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] || process.platform;
    const npm = run('npm', ['--version']).ok;
    return { hostname: os.hostname(), platform, connectorVersion: VERSION, client: options.client ?? 'terminal', node: npm ? process.versions.node : undefined, npm, harnesses, processes: runningAgents() };
  }

  /** Where a CLI lives (symlinks resolved), to pick the right updater. */
  function whereIs(cmd) {
    const found = run(IS_WINDOWS ? 'where' : 'which', [cmd], 5000);
    const first = found.ok ? found.out.split(/\r?\n/)[0].trim() : '';
    if (!first) return '';
    try { return fs.realpathSync(first); } catch { return first; }
  }

  // ── Local model apps (Ollama, LM Studio, llama.cpp server) on this computer ──
  const RUNTIME_PORTS = (process.env.AGENTHUB_LOCAL_PORTS || '11434,1234,8080,8033').split(',').map(Number).filter(p => p > 0 && p < 65536);
  const RUNTIME_NAMES = { 11434: 'Ollama', 1234: 'LM Studio', 8080: 'llama.cpp server', 8033: 'llama.cpp server' };
  let runtimes = [];

  async function detectRuntimes() {
    const found = await Promise.all(RUNTIME_PORTS.map(async port => {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(1500) });
        if (!res.ok) return null;
        const data = await res.json();
        const models = (Array.isArray(data?.data) ? data.data : []).map(m => String(m?.id || '')).filter(Boolean).slice(0, 200);
        const name = RUNTIME_NAMES[port] || `Local model server (port ${port})`;
        const canDownload = port === 11434 && run('ollama', ['--version'], 5000).ok;
        return { id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, port, models, canDownload };
      } catch {
        return null;
      }
    }));
    runtimes = found.filter(Boolean);
    return runtimes;
  }

  /**
   * Agent apps running on this computer right now, found by process name. Only names are reported:
   * never command lines, paths or anything else about other programs.
   */
  const AGENT_PROCESSES = [
    // Case-sensitive: the Claude desktop app is "Claude" / "Claude.exe", Claude Code is lowercase.
    ['claude', /(^|[\\/])claude(\.exe)?(\s|$)|@anthropic-ai[\\/]claude-code|[\\/]claude[\\/]versions[\\/]/],
    ['codex', /(^|[\\/])codex(\.exe)?(\s|$)|@openai[\\/]codex/i],
    ['grok', /(^|[\\/])grok(\.exe)?(\s|$)|grok-cli/i],
    ['ollama', /(^|[\\/])ollama(\.exe)?(\s|$)/i],
    ['lmstudio', /lm studio|(^|[\\/])lms(\.exe)?(\s|$)/i],
    ['llama.cpp', /(^|[\\/])llama-server(\.exe)?(\s|$)/i],
    ['hermes', /(^|[\\/])hermes(\.exe)?(\s|$)|hermes-agent/i],
    ['openclaw', /(^|[\\/])openclaw(\.exe)?(\s|$)/i],
  ];
  function runningAgents() {
    const list = IS_WINDOWS ? run('tasklist', ['/fo', 'csv', '/nh'], 8000) : run('ps', ['-A', '-o', 'args='], 8000);
    if (!list.ok) return [];
    const lines = list.out.split(/\r?\n/).map(line => (IS_WINDOWS ? line.split('","')[0].replace(/^"/, '') : line))
      // This connector's own jobs and checks aren't "running agents".
      .filter(line => !/agenthub/i.test(line) && !/\s--version(\s|$)/.test(line));
    return AGENT_PROCESSES.filter(([, pattern]) => lines.some(line => pattern.test(line))).map(([id]) => id);
  }

  async function sendReport() {
    try {
      if (stopped) return false;
      const [detected, runtimes] = await Promise.all([detect(), detectRuntimes()]);
      const report = { ...detected, runtimes };
      const res = await api('POST', '/api/connector/report', { ...report, activity });
      if (!res.ok) throw new Error(`Report request failed (${res.status}).`);
      options.onStatus?.({ state: 'online', report });
      return true;
    } catch (error) {
      if (!stopped) { options.onStatus?.({ state: 'offline', error: error.message }); log('Could not reach AgentHub:', error.message); }
      return false;
    }
  }
  // One report at a time, in order. Otherwise a slow report started before an update (it waits on the
  // local model apps) could arrive after the one made once it finished, and bring back the old version.
  let reporting = Promise.resolve();
  function report() {
    reporting = reporting.then(sendReport);
    return reporting;
  }

  async function runJob(command) {
    const { harness, model, prompt, files = [] } = command.payload;
    if (!PACKAGES[harness] || typeof prompt !== 'string') throw new Error('Unknown job.');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenthub-job-'));
    try {
      const fileDir = harness === 'claude' ? path.join(dir, 'attachments') : dir;
      fs.mkdirSync(fileDir, { recursive: true });
      const images = [];
      for (const file of files) {
        const res = await api('GET', `/api/connector/commands/${command.id}/files/${encodeURIComponent(file.id)}`);
        if (!res.ok) continue;
        const target = path.join(fileDir, safeName(file.name));
        fs.writeFileSync(target, Buffer.from(await res.arrayBuffer()));
        if (file.kind === 'image') images.push(target);
      }
      const chosenModel = typeof model === 'string' && /^[A-Za-z0-9._:-]{1,64}$/.test(model) && model !== 'default' ? model : null;
      const args = harness === 'codex'
        ? ['--search', 'exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--color', 'never', '--json',
          '-c', 'model_reasoning_summary=detailed', ...images.flatMap(image => ['-i', image]), '-C', dir, ...(chosenModel ? ['-m', chosenModel] : []), '-']
        : ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'default', '--max-turns', '40',
          '--allowedTools', 'WebSearch,WebFetch', '--disallowedTools', CLAUDE_DISALLOWED, ...(chosenModel ? ['--model', chosenModel] : [])];

      log(`Running a ${NAMES[harness]} job…`);
      const child = spawn(harness, shellArgs(args), { cwd: dir, shell: IS_WINDOWS, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      running.set(command.id, child);
      let pending = '';
      let stderr = '';
      const flush = async () => {
        if (!pending) return;
        const chunk = pending;
        pending = '';
        await api('POST', `/api/connector/commands/${command.id}/output`, { chunk }).catch(() => {});
      };
      const timer = setInterval(() => { void flush(); }, 400);
      child.stdout.on('data', data => { pending += data; });
      child.stderr.on('data', data => { stderr = (stderr + data).slice(-4000); });
      child.stdin.on('error', () => {});
      child.stdin.end(prompt);
      const exitCode = await new Promise(resolve => { child.on('close', resolve); child.on('error', () => resolve(null)); });
      clearInterval(timer);
      await flush();
      running.delete(command.id);
      log(`${NAMES[harness]} job ${exitCode === 0 ? 'finished' : `ended (exit ${exitCode})`}.`);
      return { exitCode, stderr };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      if (harness === 'claude') removeClaudeTranscript(dir);
    }
  }

  /** Chats with a local model through its app on this computer (only ports this connector found). */
  async function runLocalModel(command) {
    const { port, model, prompt, files = [] } = command.payload;
    if (!runtimes.some(r => r.port === port)) await detectRuntimes();
    const runtime = runtimes.find(r => r.port === port);
    if (!runtime) throw new Error('That local model app is not running on this computer.');
    if (typeof model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/.test(model) || typeof prompt !== 'string') throw new Error('Unknown local model.');

    const images = [];
    for (const file of files) {
      if (file.kind !== 'image') continue;
      const res = await api('GET', `/api/connector/commands/${command.id}/files/${encodeURIComponent(file.id)}`);
      if (res.ok) images.push(`data:${res.headers.get('content-type')?.startsWith('image/') ? res.headers.get('content-type') : 'image/png'};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`);
    }
    const content = images.length ? [{ type: 'text', text: prompt }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))] : prompt;

    log(`Running ${model} on ${runtime.name}…`);
    const controller = new AbortController();
    running.set(command.id, { kill: () => controller.abort() });
    let pending = '';
    const emit = event => { pending += `${JSON.stringify(event)}\n`; };
    const flush = async () => {
      if (!pending) return;
      const chunk = pending;
      pending = '';
      await api('POST', `/api/connector/commands/${command.id}/output`, { chunk }).catch(() => {});
    };
    const timer = setInterval(() => { void flush(); }, 400);
    const limit = setTimeout(() => controller.abort(), 10 * 60_000); // works on Node 18+
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: [{ role: 'user', content }], stream: true, stream_options: { include_usage: true } }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const text = (await res.text().catch(() => '')).slice(0, 400);
        emit({ type: 'error', message: `${runtime.name} answered ${res.status}${text ? `: ${text}` : ''}` });
        return { exitCode: 1 };
      }
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const part of res.body) {
        buffer += decoder.decode(part, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const data = line.trim().replace(/^data:\s*/, '');
          if (!data || data === '[DONE]' || !data.startsWith('{')) continue;
          let event;
          try { event = JSON.parse(data); } catch { continue; }
          const delta = event.choices?.[0]?.delta ?? {};
          if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) emit({ type: 'reasoning', text: delta.reasoning_content });
          else if (typeof delta.reasoning === 'string' && delta.reasoning) emit({ type: 'reasoning', text: delta.reasoning });
          if (typeof delta.content === 'string' && delta.content) emit({ type: 'delta', text: delta.content });
          if (event.usage) emit({ type: 'done', usage: event.usage });
          if (event.error) emit({ type: 'error', message: String(event.error.message || event.error) });
        }
      }
      log(`${model} finished.`);
      return { exitCode: 0 };
    } catch (error) {
      emit({ type: 'error', message: controller.signal.aborted ? 'Cancelled.' : `Couldn't reach ${runtime.name}: ${error.message}` });
      return { exitCode: 1 };
    } finally {
      clearInterval(timer);
      clearTimeout(limit);
      await flush();
      running.delete(command.id);
    }
  }

  /**
   * The fixed install/sign-in commands. Nothing here comes from the server.
   * `shell` is only for npm/codex/claude, which are .cmd files on Windows; PowerShell and bash
   * are started directly so their arguments reach them unchanged.
   */
  function task(kind, harness) {
    const verb = kind === 'install' ? 'Installing' : 'Updating';
    if (kind === 'login') {
      return harness === 'codex'
        ? { kind, harness, cmd: 'codex', args: ['login'], shell: IS_WINDOWS, title: 'Sign in to Codex: finish in the browser window that opens' }
        : { kind, harness, cmd: 'claude', args: hasClaudeAuthCommand ? ['auth', 'login'] : [], shell: IS_WINDOWS,
          title: hasClaudeAuthCommand ? 'Claude Code sign-in' : 'Claude Code sign-in: type /login, finish in your browser, then type /exit' };
    }
    const pkg = `${PACKAGES[harness]}@latest`;
    if (kind === 'update') {
      // Update with the tool that installed it. Running npm over a native or Homebrew install adds a
      // second copy that the PATH never reaches, so the old version stays and Update keeps coming back.
      const location = whereIs(harness);
      if (harness === 'claude') {
        const cask = location.match(/[\\/]Caskroom[\\/](claude-code(?:@latest)?)[\\/]/i)?.[1];
        if (cask) return { kind, harness, cmd: 'brew', args: ['upgrade', '--cask', cask], shell: false, title: 'Updating Claude Code' };
        if (IS_WINDOWS && /[\\/]WinGet[\\/](?:Packages[\\/])?Anthropic\.ClaudeCode(?:_|[\\/])/i.test(location)) {
          return { kind, harness, cmd: 'winget', args: ['upgrade', '--id', 'Anthropic.ClaudeCode', '--exact'], shell: false, title: 'Updating Claude Code' };
        }
        const npmInstall = /[\\/]@anthropic-ai[\\/]claude-code[\\/]/i.test(location)
          || (IS_WINDOWS && location.endsWith('.cmd') && fs.existsSync(path.join(path.dirname(location), 'node_modules', ...PACKAGES.claude.split('/'))));
        return npmInstall
          ? { kind, harness, cmd: 'npm', args: ['install', '-g', pkg], shell: IS_WINDOWS, title: 'Updating Claude Code' }
          : { kind, harness, cmd: 'claude', args: ['update'], shell: IS_WINDOWS, title: 'Updating Claude Code' };
      }
      if (/[\\/](Cellar|Caskroom)[\\/]codex[\\/]/i.test(location)) {
        return { kind, harness, cmd: 'brew', args: ['upgrade', /Caskroom/i.test(location) ? '--cask' : '--formula', 'codex'], shell: false, title: 'Updating Codex' };
      }
    }
    if (harness === 'claude') {
      return IS_WINDOWS
        ? { kind, harness, cmd: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'], shell: false, title: `${verb} Claude Code` }
        : { kind, harness, cmd: 'bash', args: ['-c', 'curl -fsSL https://claude.ai/install.sh | bash'], shell: false, title: `${verb} Claude Code` };
    }
    if (run('npm', ['--version']).ok) return { kind, harness, cmd: 'npm', args: ['install', '-g', pkg], shell: IS_WINDOWS, title: `${verb} ${NAMES[harness]}` };
    // Codex needs Node.js. Install it with the system's package manager when there is one.
    if (IS_WINDOWS && run('winget', ['--version']).ok) {
      const script = [
        'winget install -e --id OpenJS.NodeJS.LTS --silent --accept-source-agreements --accept-package-agreements',
        "$env:Path = $env:ProgramFiles + '\\nodejs;' + $env:APPDATA + '\\npm;' + $env:Path",
        `npm install -g ${pkg}`,
        'exit $LASTEXITCODE',
      ].join('; ');
      return { kind, harness, cmd: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], shell: false, title: `${verb} Node.js and Codex` };
    }
    if (!IS_WINDOWS && run('brew', ['--version']).ok) {
      return { kind, harness, cmd: 'bash', args: ['-c', `brew install node && npm install -g ${pkg}`], shell: false, title: `${verb} Node.js and Codex` };
    }
    return null;
  }

  async function handle(command) {
    const { type, payload = {} } = command;
    const harness = payload.harness;
    let result = { exitCode: 0 };
    try {
      if (type === 'run' && payload.harness === 'local') {
        result = await runLocalModel(command);
      } else if (type === 'run') {
        result = await runJob(command);
      } else if (type === 'pull' && typeof payload.model === 'string' && /^[a-z0-9][a-z0-9._:/-]{0,119}$/i.test(payload.model)) {
        const job = { kind: 'pull', harness: 'local', cmd: 'ollama', args: ['pull', payload.model], shell: false, title: `Downloading ${payload.model}` };
        activity = job.title;
        void report();
        const outcome = options.interactive ? await options.interactive(job) : null;
        const code = typeof outcome === 'number' || outcome === null ? outcome : outcome.exitCode;
        const detail = outcome && typeof outcome === 'object' && outcome.detail ? `: ${outcome.detail}` : '.';
        result = { exitCode: code, error: code === 0 ? undefined : `Downloading ${payload.model} failed${detail}` };
      } else if (type === 'cancel') {
        running.get(payload.commandId)?.kill();
        return;
      } else if ((type === 'install' || type === 'update' || type === 'login') && PACKAGES[harness]) {
        const job = task(type, harness);
        if (!job) {
          result = { exitCode: null, error: 'Codex needs Node.js. Install the LTS version from nodejs.org on this computer, then click Install again.' };
        } else {
          const before = type === 'update' ? run(harness, ['--version']).out.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0] : undefined;
          activity = job.title.split(':')[0];
          void report();
          // Hosts return an exit code, or { exitCode, detail } with the last lines of output.
          const outcome = options.interactive ? await options.interactive(job) : null;
          const code = typeof outcome === 'number' || outcome === null ? outcome : outcome.exitCode;
          const detail = outcome && typeof outcome === 'object' && outcome.detail ? `: ${outcome.detail}` : '.';
          result = { exitCode: code, error: code === 0 ? undefined : `${job.title.split(':')[0]} failed${detail}` };
          if (type === 'update' && code === 0) {
            delete latestCache[harness];
            delete upToDate[harness];
            const updated = run(harness, ['--version']);
            const after = updated.ok ? updated.out.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0] : undefined;
            if (!after) {
              result = { exitCode: 1, error: `${NAMES[harness]} could not be found after updating. Check the installation on this computer and scan again.` };
            } else if (after === before) {
              if (job.cmd === 'npm') {
                result = { exitCode: 1, error: `${NAMES[harness]} is still ${after}: another copy at ${whereIs(harness) || 'an earlier place on the PATH'} comes first. Update or remove that copy, then click Check again.` };
              } else {
                upToDate[harness] = { installed: after, available: await latestVersion(harness) };
              }
            }
          }
          if (type === 'install' && code === 0 && !run(harness, ['--version']).ok) {
            result = { exitCode: 1, error: `${NAMES[harness]} could not be found after installing. Check the installation on this computer and scan again.` };
          }
          if (type === 'login' && harness === 'claude' && hasClaudeAuthCommand && code === 0 && claudeAuthStatus() !== true) {
            result = { exitCode: 1, error: 'Claude Code still reports that it is signed out. Finish signing in on the computer and scan again.' };
          }
        }
      } else if (type !== 'check') {
        result = { exitCode: null, error: 'Unknown request.' };
      }
    } catch (error) {
      result = { exitCode: null, error: error.message };
    } finally {
      activity = '';
    }
    // Report the new state first, so AgentHub never shows the old version after "done".
    if (type !== 'run' && !await report() && result.exitCode === 0) {
      result = { exitCode: 1, error: 'AgentHub could not refresh this computer after the request. Scan for agents again.' };
    }
    await api('POST', `/api/connector/commands/${command.id}/done`, result).catch(() => {});
  }

  async function loop() {
    await report();
    const timer = setInterval(() => { if (!stopped) void report(); }, 60_000);
    let failures = 0;
    while (!stopped) {
      try {
        const res = await api('GET', '/api/connector/poll');
        failures = 0;
        if (res.status === 200) {
          const { command } = await res.json();
          if (command.type === 'run' && running.size >= MAX_RUNS) {
            await api('POST', `/api/connector/commands/${command.id}/done`, { exitCode: null, error: 'This computer is already running two jobs.' });
          } else {
            void handle(command);
          }
        }
      } catch (error) {
        if (stopped) break;
        failures++;
        options.onStatus?.({ state: 'offline', error: error.message });
        log('Connection problem, retrying:', error.message);
        await new Promise(resolve => setTimeout(resolve, Math.min(30_000, 1000 * 2 ** Math.min(failures, 5))));
      }
    }
    clearInterval(timer);
  }

  void loop();
  return {
    stop() { stopped = true; for (const child of running.values()) child.kill(); },
    check: () => report(),
  };
}

// ── Command-line use ──
function cliMain() {
  const configDir = path.join(os.homedir(), '.agenthub');
  const configFile = path.join(configDir, 'config.json');
  const args = process.argv.slice(2);
  const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch { /* first run */ }
  const server = (flag('--server') || saved.server || '').replace(/\/+$/, '');
  const key = flag('--key') || saved.key;
  if (!server || !key) {
    console.error('AgentHub Connector is not set up yet.\nCopy the command from AgentHub → Connections → Add a computer.');
    process.exit(1);
  }
  if (!/^https?:\/\//.test(server) || !/^ahc_[A-Za-z0-9_-]{20,}$/.test(key)) {
    console.error('The --server or --key value looks wrong. Copy the command again from AgentHub.');
    process.exit(1);
  }
  if (flag('--server') || flag('--key')) {
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(configFile, JSON.stringify({ server, key }, null, 2), { mode: 0o600 });
  }

  let quiet = false; // while an installer or sign-in owns the terminal
  const log = (...parts) => { if (!quiet) console.log(`[${new Date().toLocaleTimeString()}]`, ...parts); };
  console.log(`AgentHub Connector ${VERSION} — connected to ${server}`);
  console.log('Keep this window open to run Codex and Claude Code jobs from AgentHub. Press Ctrl+C to stop.\n');
  startConnector({
    server, key, log,
    onStatus: status => {
      if (status.state === 'revoked') {
        console.error('\nAgentHub no longer recognises this computer (it was removed). Add it again from Connections.');
        process.exit(2);
      }
    },
    interactive: job => new Promise(resolve => {
      quiet = true;
      console.log(`\n── ${job.title} ──`);
      const child = spawn(job.cmd, job.shell ? shellArgs(job.args) : job.args, { stdio: 'inherit', shell: job.shell });
      const done = code => {
        quiet = false;
        console.log(`── done (${code === 0 ? 'ok' : `exit ${code}`}) ──\n`);
        if (code !== 0 && job.cmd === 'npm') console.log(IS_WINDOWS ? 'Tip: run this terminal as Administrator, or install Node.js with nvm-windows.' : `Tip: for a permissions error, install Node.js with nvm or run: sudo npm install -g ${job.args[2]}`);
        resolve(code);
      };
      child.on('close', done);
      child.on('error', () => done(null));
    }),
  });
}

/** True only when this file was started directly (`node agenthub-connector.mjs`), never inside the desktop app. */
function startedFromTerminal() {
  if (process.versions.electron || !process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
  } catch {
    return false; // argv[1] isn't a file path (for example an app launch flag)
  }
}

if (startedFromTerminal()) cliMain();
