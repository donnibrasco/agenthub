import { useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Cpu, Download, ExternalLink, Loader2, Plus, X } from 'lucide-react';
import type { NeuroAgent } from '../context/NeuroContext';
import type { Device, LocalRuntime } from '../lib/devices';
import { localModelEndpoint } from '../lib/modelConnection';
import { useEscapeKey } from '../lib/useEscapeKey';

/** Popular models Ollama can download. Sizes are approximate download sizes. */
const CATALOG: { name: string; label: string; size: string; note: string }[] = [
  { name: 'llama3.2', label: 'Llama 3.2 (3B)', size: '≈2 GB', note: 'Meta. Fast, good for everyday questions and drafts.' },
  { name: 'gemma3:4b', label: 'Gemma 3 (4B)', size: '≈3.3 GB', note: 'Google. Can also look at attached images.' },
  { name: 'qwen3:8b', label: 'Qwen 3 (8B)', size: '≈5.2 GB', note: 'Alibaba. Strong reasoning; shows its thinking.' },
  { name: 'deepseek-r1:8b', label: 'DeepSeek-R1 (8B)', size: '≈5.2 GB', note: 'Reasoning model; shows its thinking.' },
  { name: 'qwen2.5-coder:7b', label: 'Qwen 2.5 Coder (7B)', size: '≈4.7 GB', note: 'Writing and explaining code.' },
  { name: 'mistral', label: 'Mistral (7B)', size: '≈4.1 GB', note: 'Mistral AI. Solid general model.' },
  { name: 'gpt-oss:20b', label: 'gpt-oss (20B)', size: '≈14 GB', note: "OpenAI's open-weight model. Needs a computer with 16 GB+ memory." },
];

function Pill({ tone, children }: { tone: 'ok' | 'muted' | 'busy'; children: ReactNode }) {
  const styles = { ok: 'border-positive/25 bg-positive-soft text-positive', muted: 'border-line bg-workspace text-muted', busy: 'border-[#3562a6]/25 bg-[#eaf2fe] text-[#3562a6]' }[tone];
  const Icon = { ok: CheckCircle2, muted: AlertCircle, busy: Loader2 }[tone];
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${styles}`}><Icon aria-hidden="true" className={`size-3.5 ${tone === 'busy' ? 'motion-safe:animate-spin' : ''}`} /> {children}</span>;
}

function GetModelsDialog({ device, runtime, onPull, onClose }: { device: Device; runtime: LocalRuntime; onPull: (model: string) => void; onClose: () => void }) {
  const [custom, setCustom] = useState('');
  useEscapeKey(true, onClose);
  const valid = /^[a-z0-9][a-z0-9._:/-]{0,119}$/i.test(custom.trim());
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="get-models-title" className="fixed inset-0 z-50 grid place-items-center bg-rail/40 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl space-y-5 overflow-y-auto rounded-2xl border border-line bg-white p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="get-models-title" className="text-xl font-semibold tracking-tight">Get models for {device.name}</h2>
            <p className="mt-1 text-sm text-muted">Downloads with Ollama on that computer. Larger models answer better but need more memory and disk.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-muted hover:bg-lavender"><X aria-hidden="true" className="size-5" /></button>
        </div>
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {CATALOG.map(item => {
            const have = runtime.models.some(m => m === item.name || m === `${item.name}:latest`);
            return (
              <li key={item.name} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{item.label} <span className="font-normal text-[#626c83]">· {item.size}</span></p>
                  <p className="text-sm text-muted">{item.note}</p>
                </div>
                {have ? <Pill tone="ok">Downloaded</Pill> : (
                  <button type="button" onClick={() => { onPull(item.name); onClose(); }} className="workspace-button min-h-9"><Download aria-hidden="true" className="size-4" /> Download</button>
                )}
              </li>
            );
          })}
        </ul>
        <form onSubmit={event => { event.preventDefault(); if (valid) { onPull(custom.trim()); onClose(); } }} className="space-y-2">
          <label htmlFor="custom-model" className="text-sm font-medium text-[#444c65]">Another model from the Ollama library or Hugging Face</label>
          <div className="flex flex-wrap gap-2">
            <input id="custom-model" value={custom} onChange={e => setCustom(e.target.value)} placeholder="e.g. phi4-mini or hf.co/org/model-GGUF:Q4_K_M" spellCheck={false}
              className="workspace-input min-h-10 min-w-0 flex-1 font-mono text-sm" />
            <button type="submit" disabled={!valid} className="workspace-primary min-h-10"><Download aria-hidden="true" className="size-4" /> Download</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Local models on one computer: its model apps, their models, and agents for them. */
export function LocalModels({ device, agents, addingTarget, onAdd, onPull }: {
  device: Device;
  agents: NeuroAgent[];
  onAdd: (runtime: LocalRuntime, model: string) => void;
  addingTarget: string | null;
  onPull: (model: string) => void;
}) {
  const [catalogFor, setCatalogFor] = useState<LocalRuntime | null>(null);
  const runtimes = device.report.runtimes ?? [];
  const download = device.actions?.local;
  const downloading = download?.status === 'running';
  const downloadable = runtimes.find(runtime => runtime.canDownload);
  const downloadFailed = download?.status === 'failed' && download.finishedAt && Date.now() - Date.parse(download.finishedAt) < 30 * 60_000;

  const header = (
    <div className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#eaf2fe] text-[#3562a6]"><Cpu aria-hidden="true" className="size-5" /></span>
      <div className="min-w-[8rem] flex-1">
        <p className="text-sm font-semibold">Local models</p>
        <p className="mt-1 text-xs text-muted">
          {runtimes.length ? runtimes.map(r => `${r.name} · ${r.models.length} model${r.models.length === 1 ? '' : 's'}`).join(' · ') : 'Add models from Ollama, LM Studio, or llama.cpp.'}
        </p>
        {downloadFailed && <p role="alert" className="mt-1 text-sm text-[#a4273d]">{download?.error}</p>}
      </div>
      {!device.online ? <Pill tone="muted">Offline</Pill> : downloading ? <Pill tone="busy">Downloading {download?.model}…</Pill> : <Pill tone={runtimes.length ? 'ok' : 'muted'}>{runtimes.length ? 'Running' : 'Not found'}</Pill>}
      {downloadable && device.online && (
        <button type="button" disabled={downloading} onClick={() => setCatalogFor(downloadable)} className="workspace-button min-h-9"><Download aria-hidden="true" className="size-4" /> Get models</button>
      )}
    </div>
  );

  if (!runtimes.length) {
    return (
      <li>
        {header}
        {device.online && <details className="border-t border-line bg-[#f8f9fd] px-4 py-3 text-sm text-[#444c65] sm:pl-[4.5rem]">
          <summary className="cursor-pointer font-medium text-accent">Set up a local model app</summary>
          <div className="mt-3 space-y-2">
            <p>Install a model app on {device.name}, open it, then use <strong>Scan for agents</strong> above.</p>
            <ul className="list-disc space-y-1 pl-5">
              <li><a className="font-medium text-accent underline underline-offset-2" href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama</a> lets you download models from AgentHub.</li>
              <li>In <a className="font-medium text-accent underline underline-offset-2" href="https://lmstudio.ai" target="_blank" rel="noreferrer">LM Studio</a>, turn on the local server from the Developer tab.</li>
            </ul>
            <p>For Bonsai models, search “Bonsai” in LM Studio or use llama.cpp with <a className="inline-flex items-center gap-0.5 font-medium text-accent underline underline-offset-2" href="https://github.com/PrismML-Eng/Bonsai-demo" target="_blank" rel="noreferrer">PrismML’s guide <ExternalLink aria-hidden="true" className="size-3" /></a>.</p>
          </div>
        </details>}
      </li>
    );
  }

  return (
    <li>
      {header}
      <ul className="divide-y divide-line border-t border-line bg-[#f8f9fd]">
        {runtimes.flatMap(runtime => runtime.models.map(model => {
          const endpoint = localModelEndpoint(device.id, runtime.port);
          const agent = agents.find(a => a.endpointUrl === endpoint && a.model === model);
          const adding = addingTarget === `${device.id}:local:${runtime.port}:${model}`;
          return (
            <li key={`${runtime.port}:${model}`} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:pr-5 sm:pl-[4.5rem]">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink">{agent?.name ?? model}</p>
                <p className="truncate text-xs text-[#626c83]">{model} · {runtime.name}{agent ? ` · ${agent.tokens.toLocaleString()} tokens` : ''}</p>
              </div>
              {agent ? <Pill tone="ok">Connected</Pill> : device.online && (
                <button type="button" onClick={() => onAdd(runtime, model)} disabled={Boolean(addingTarget)} aria-label={`Add ${model} on ${device.name}`} className="workspace-button min-h-9">
                  {adding ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Plus aria-hidden="true" className="size-4" />} {adding ? 'Adding…' : 'Add agent'}
                </button>
              )}
            </li>
          );
        }))}
        {runtimes.every(r => !r.models.length) && <li className="py-3 pl-4 text-sm text-muted sm:pl-14">No models yet. {runtimes.some(r => r.canDownload) ? 'Click Get models to download one.' : 'Download one in your local model app.'}</li>}
      </ul>
      {catalogFor && <GetModelsDialog device={device} runtime={catalogFor} onPull={onPull} onClose={() => setCatalogFor(null)} />}
    </li>
  );
}
