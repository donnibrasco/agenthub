import type { Device, Harness, LocalRuntime } from './devices';
import { isClaudeCodeProvider, isCodexCliProvider, isLocalModelProvider, localAgentEndpoint, localModelEndpoint, parseLocalAgentEndpoint, parseLocalModelPort, type ModelProvider } from './modelConnection';

/**
 * Agents found on connected computers that aren't in AgentHub yet: signed-in Codex / Claude Code,
 * and models served by Ollama, LM Studio or llama.cpp. AgentHub asks before adding any of them.
 */

export interface FoundAgent {
  /** Stable id, used to remember "Not now". */
  key: string;
  device: Device;
  title: string;
  detail: string;
  /** Its app is running on the computer right now. */
  running: boolean;
  add:
    | { kind: 'harness'; harness: Harness; provider: ModelProvider }
    | { kind: 'local'; runtime: LocalRuntime; model: string };
}

/** Agent apps AgentHub can see running but can't add from a computer (they connect as API agents). */
export interface RunningElsewhere {
  key: string;
  title: string;
  detail: string;
}

interface AgentLike { provider?: string; endpointUrl?: string; model?: string }

const HARNESSES: { id: Harness; name: string; provider: ModelProvider; account: string }[] = [
  { id: 'codex', name: 'Codex', provider: 'Codex CLI', account: 'ChatGPT' },
  { id: 'claude', name: 'Claude Code', provider: 'Claude Code', account: 'Claude' },
];

const API_ONLY: Record<string, { name: string; hint: string }> = {
  grok: { name: 'Grok', hint: 'Connect it with an xAI API key: Connect API agent → Grok (xAI).' },
  hermes: { name: 'Hermes', hint: 'Connect it as an API agent with a URL the AgentHub server can reach.' },
  openclaw: { name: 'OpenClaw', hint: 'Connect it as an API agent with a URL the AgentHub server can reach.' },
};

export function discoverAgents(devices: Device[], agents: AgentLike[]): { found: FoundAgent[]; elsewhere: RunningElsewhere[] } {
  const found: FoundAgent[] = [];
  const elsewhere: RunningElsewhere[] = [];
  const endpoints = new Set(agents.map(a => a.endpointUrl?.trim()).filter(Boolean));

  for (const device of devices) {
    if (!device.paired || !device.online) continue;
    const processes = new Set(device.report.processes ?? []);

    for (const h of HARNESSES) {
      const report = device.report.harnesses?.[h.id];
      if (!report?.installed || !report.signedIn) continue;
      if (endpoints.has(localAgentEndpoint(h.provider, device.id))) continue;
      found.push({
        key: `${device.id}:${h.id}`, device, running: processes.has(h.id),
        title: `${h.name} on ${device.name}`,
        detail: [report.version && `v${report.version}`, `signed in with ${h.account}`].filter(Boolean).join(' · '),
        add: { kind: 'harness', harness: h.id, provider: h.provider },
      });
    }

    for (const runtime of device.report.runtimes ?? []) {
      const endpoint = localModelEndpoint(device.id, runtime.port);
      for (const model of runtime.models) {
        if (agents.some(a => a.endpointUrl === endpoint && a.model === model)) continue;
        found.push({
          // The app answered the connector, so it's running.
          key: `${device.id}:local:${runtime.port}:${model}`, device, running: true,
          title: `${model} on ${device.name}`,
          detail: `Local model in ${runtime.name}`,
          add: { kind: 'local', runtime, model },
        });
      }
    }

    for (const [id, info] of Object.entries(API_ONLY)) {
      if (processes.has(id)) elsewhere.push({ key: `${device.id}:${id}`, title: `${info.name} is running on ${device.name}`, detail: info.hint });
    }
  }
  return { found, elsewhere };
}

/** The discovery key for an agent that's already added, so revoking it doesn't bring it straight back as "found". */
export function discoveryKey(agent: AgentLike): string | null {
  const deviceId = parseLocalAgentEndpoint(agent.endpointUrl ?? '');
  if (!deviceId) return null;
  if (isClaudeCodeProvider(agent.provider)) return `${deviceId}:claude`;
  if (isCodexCliProvider(agent.provider)) return `${deviceId}:codex`;
  const port = parseLocalModelPort(agent.endpointUrl ?? '');
  return isLocalModelProvider(agent.provider) && port && agent.model ? `${deviceId}:local:${port}:${agent.model}` : null;
}
