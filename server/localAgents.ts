import type { EndpointProbeResult } from '../src/lib/modelConnection.ts';
import { isClaudeCodeProvider, isLocalModelProvider, parseLocalAgentEndpoint, parseLocalModelPort } from '../src/lib/modelConnection.ts';
import { createLocalModelCollector } from './localModelCollector.ts';
import type { AgentStep } from '../src/lib/agentSteps.ts';
import type { AgentAttachment } from './attachments.ts';
import { prepareAttachments } from './attachments.ts';
import { claudeFriendlyError, createClaudeCollector } from './claudeCode.ts';
import { codexFriendlyError, createCodexCollector } from './codexCli.ts';
import type { DeviceHub, Harness } from './devices.ts';
import type { PromptRunResult } from './modelProxy.ts';

/** Runs Codex / Claude Code agents on the person's own computer through the AgentHub connector. */

let hub: DeviceHub | null = null;

export function configureLocalAgents(deviceHub: DeviceHub) {
  hub = deviceHub;
}

const HARNESS_NAME: Record<Harness, string> = { codex: 'Codex', claude: 'Claude Code' };
/** Codex's error when its model isn't available to a ChatGPT sign-in. */
export const CHATGPT_MODEL_ERROR = /model is not supported when using Codex with a ChatGPT account/i;

function resolve(provider: string, endpointUrl: string) {
  const harness: Harness = isClaudeCodeProvider(provider) ? 'claude' : 'codex';
  const deviceId = parseLocalAgentEndpoint(endpointUrl);
  const device = deviceId && hub ? hub.get(deviceId) : undefined;
  return { harness, device };
}

/** The local model app (Ollama, LM Studio, llama.cpp) a Local model agent uses, if it's running. */
function localRuntime(endpointUrl: string) {
  const deviceId = parseLocalAgentEndpoint(endpointUrl);
  const port = parseLocalModelPort(endpointUrl);
  const device = deviceId && hub ? hub.get(deviceId) : undefined;
  return { device, port, runtime: device?.report.runtimes?.find(r => r.port === port) };
}

function problem(provider: string, endpointUrl: string, model = ''): string | null {
  const { harness, device } = resolve(provider, endpointUrl);
  if (!hub) return 'Computers are not available on this server.';
  if (!device) return 'This agent is not linked to a computer. Remove it and add it again from Connections.';
  if (!device.online) return `${device.name} is offline. Start the AgentHub connector on it (Connections → ${device.name}).`;
  if (isLocalModelProvider(provider)) {
    const { runtime, port } = localRuntime(endpointUrl);
    if (!runtime) return `The local model app on ${device.name} (port ${port}) isn't running. Open Ollama, LM Studio or your llama.cpp server there, then try again.`;
    if (model && runtime.models.length && !runtime.models.includes(model)) return `${runtime.name} on ${device.name} doesn't have the model "${model}". Pick one it has in Connections.`;
    return null;
  }
  const report = device.report.harnesses?.[harness];
  if (!report?.installed) return `${HARNESS_NAME[harness]} is not installed on ${device.name}. Click “Install” next to it in Connections.`;
  if (report.signedIn === false) return `${HARNESS_NAME[harness]} is not signed in on ${device.name}. Click “Sign in” next to it in Connections.`;
  return null;
}

export async function probeLocalAgent(provider: string, endpointUrl: string): Promise<EndpointProbeResult> {
  const issue = problem(provider, endpointUrl);
  if (isLocalModelProvider(provider)) {
    const { runtime, device } = localRuntime(endpointUrl);
    return { reachable: !issue, latencyMs: 1, message: issue ?? `${runtime!.name} is running on ${device!.name}.`, modelIds: issue ? undefined : runtime!.models };
  }
  const { harness, device } = resolve(provider, endpointUrl);
  const version = device?.report.harnesses?.[harness]?.version;
  return {
    reachable: !issue,
    latencyMs: 1,
    message: issue ?? `${HARNESS_NAME[harness]}${version ? ` ${version}` : ''} is ready on ${device!.name}.`,
    modelIds: issue ? undefined : harness === 'claude' ? ['default', 'sonnet', 'opus', 'haiku'] : ['default'],
  };
}

/** Names files uniquely for the run folder and describes them in the prompt. */
function filesForRun(attachments: AgentAttachment[], harness: Harness) {
  const used = new Set<string>();
  const files: { id: string; name: string; kind: string }[] = [];
  const notes: string[] = [];
  const textOnly: AgentAttachment[] = [];
  for (const a of attachments) {
    const sendable = a.kind === 'image' || (harness === 'claude' && (a.kind === 'text' || a.mime === 'application/pdf'));
    if (!sendable) { textOnly.push(a); continue; }
    let name = a.name;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = a.name.replace(/(\.[^.]*)?$/, ` (${i})$1`);
    used.add(name.toLowerCase());
    files.push({ id: a.id, name, kind: a.kind });
    notes.push(harness === 'claude' ? `- "attachments/${name}"` : `- Image "${name}" (attached).`);
  }
  // Codex gets text files inline; videos and other files are described for both.
  const inline = prepareAttachments(textOnly, { inlineImages: false }).promptAppendix.replace(/^\n\nAttachments from the user:\n/, '');
  const intro = harness === 'claude'
    ? 'Attachments from the user (in your working folder; open them with the Read tool):'
    : 'Attachments from the user:';
  const all = [...notes, ...(inline ? [inline] : [])];
  return { files, appendix: all.length ? `\n\n${intro}\n${all.join('\n')}` : '' };
}

export async function runLocalAgent(opts: {
  provider: string;
  endpointUrl: string;
  modelId: string;
  promptText: string;
  attachments?: AgentAttachment[];
  signal?: AbortSignal;
  onSteps?: (steps: AgentStep[]) => void;
}): Promise<PromptRunResult> {
  const start = Date.now();
  const failed = (error: string): PromptRunResult => ({ ok: false, liveUpstream: false, output: '', tokensUsed: 0, latencyMs: Math.max(1, Date.now() - start), error });
  const issue = problem(opts.provider, opts.endpointUrl, isLocalModelProvider(opts.provider) ? opts.modelId.trim() : '');
  if (issue) return failed(issue);
  if (isLocalModelProvider(opts.provider)) return runLocalModel(opts, start);
  const { harness, device } = resolve(opts.provider, opts.endpointUrl);

  const { files, appendix } = filesForRun(opts.attachments ?? [], harness);

  const attempt = async (model: string) => {
    const collector = harness === 'claude' ? createClaudeCollector() : createCodexCollector();
    const { done } = hub!.send(device!.id, 'run', { harness, model, prompt: opts.promptText + appendix, files }, {
      signal: opts.signal,
      onOutput: chunk => { if (collector.push(chunk)) opts.onSteps?.(collector.steps()); },
    });
    const result = await done;
    opts.signal?.throwIfAborted();
    const parsed = collector.finish();
    return { parsed, rawError: parsed.error || result.error || result.stderr || '' };
  };

  const model = opts.modelId.trim() || 'default';
  let { parsed, rawError } = await attempt(model);
  let switchedModel: string | undefined;
  // Codex's default model may not be available to ChatGPT sign-ins (e.g. "gpt-5.5"). Retry once with
  // the model this workspace uses for ChatGPT accounts, and remember it for the agent if it works.
  const fallback = process.env.CODEX_MODEL?.trim() || 'gpt-6.2-sol';
  if (harness === 'codex' && !parsed.text.trim() && CHATGPT_MODEL_ERROR.test(rawError) && model !== fallback) {
    ({ parsed, rawError } = await attempt(fallback));
    if (parsed.text.trim()) switchedModel = fallback;
  }
  if (!parsed.text.trim()) return failed(harness === 'claude' ? claudeFriendlyError(rawError) : codexFriendlyError(rawError));
  return { ok: true, liveUpstream: true, output: parsed.text, steps: parsed.steps, tokensUsed: parsed.tokens, latencyMs: Math.max(1, Date.now() - start), switchedModel };
}

/** A chat with a model served by Ollama / LM Studio / llama.cpp on the person's computer. */
async function runLocalModel(opts: Parameters<typeof runLocalAgent>[0], start: number): Promise<PromptRunResult> {
  const { device, port } = localRuntime(opts.endpointUrl);
  // Images go to the model (vision models use them); text files are added to the prompt.
  const images = (opts.attachments ?? []).filter(a => a.kind === 'image');
  const others = (opts.attachments ?? []).filter(a => a.kind !== 'image');
  const appendix = prepareAttachments(others, { inlineImages: false }).promptAppendix
    + (images.length ? `\n\nAttached image${images.length > 1 ? 's' : ''}: ${images.map(i => i.name).join(', ')}.` : '');
  const collector = createLocalModelCollector();
  const { done } = hub!.send(device!.id, 'run', {
    harness: 'local', port, model: opts.modelId.trim(), prompt: opts.promptText + appendix,
    files: images.map(i => ({ id: i.id, name: i.name, kind: i.kind })),
  }, {
    signal: opts.signal,
    onOutput: chunk => { if (collector.push(chunk)) opts.onSteps?.(collector.steps()); },
  });
  const result = await done;
  opts.signal?.throwIfAborted();
  const parsed = collector.finish();
  if (!parsed.text) {
    const reason = parsed.error || result.error || 'The local model returned no answer.';
    return { ok: false, liveUpstream: false, output: '', tokensUsed: 0, latencyMs: Math.max(1, Date.now() - start), error: reason.slice(0, 500) };
  }
  return { ok: true, liveUpstream: true, output: parsed.text, steps: parsed.steps, tokensUsed: parsed.tokens, latencyMs: Math.max(1, Date.now() - start) };
}
