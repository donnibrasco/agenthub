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

function Pill({ tone, children }: { tone: 'ok' | 'muted' | 'busy' | 'bad'; children: ReactNode }) {
  const styles = { ok: 'border-[#166b66]/25 bg-[#e9f2eb] text-[#1f6b5f]', muted: 'border-dashed border-[#cfc8bb] text-[#777064]', busy: 'border-[#2f5d8a]/25 bg-[#e8eef6] text-[#2f5d8a]', bad: 'border-[#a44e32]/25 bg-[#f9ece4] text-[#922d1d]' }[tone];
  const Icon = { ok: CheckCircle2, muted: AlertCircle, busy: Loader2, bad: AlertCircle }[tone];
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${styles}`}><Icon aria-hidden="true" className={`size-3.5 ${tone === 'busy' ? 'motion-safe:animate-spin' : ''}`} /> {children}</span>;
}

function GetModelsDialog({ device, runtime, onPull, onClose }: { device: Device; runtime: LocalRuntime; onPull: (model: string) => void; onClose: () => void }) {
  const [custom, setCustom] = useState('');
  useEscapeKey(true, onClose);
  const valid = /^[a-z0-9][a-z0-9._:/-]{0,119}$/i.test(custom.trim());
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="get-models-title" className="fixed inset-0 z-50 grid place-items-center bg-[#26251e]/40 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl space-y-5 overflow-y-auto rounded-3xl border border-[#e7e2d9] bg-[#fffdfa] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="get-models-title" className="text-xl font-semibold tracking-tight">Get models for {device.name}</h2>
            <p className="mt-1 text-sm text-[#665f54]">Downloads with Ollama on that computer. Larger models answer better but need more memory and disk.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-[#665f54] hover:bg-[#ede9e0]"><X aria-hidden="true" className="size-5" /></button>
        </div>
        <ul className="divide-y divide-[#efebe3] rounded-2xl border border-[#e7e2d9]">
          {CATALOG.map(item => {
            const have = runtime.models.some(m => m === item.name || m === `${item.name}:latest`);
            return (
              <li key={item.name} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{item.label} <span className="font-normal text-[#8a8478]">· {item.size}</span></p>
                  <p className="text-sm text-[#665f54]">{item.note}</p>
                </div>
                {have ? <Pill tone="ok">Downloaded</Pill> : (
                  <button type="button" onClick={() => { onPull(item.name); onClose(); }} className="workspace-button min-h-9"><Download aria-hidden="true" className="size-4" /> Download</button>
                )}
              </li>
            );
          })}
        </ul>
        <form onSubmit={event => { event.preventDefault(); if (valid) { onPull(custom.trim()); onClose(); } }} className="space-y-2">
          <label htmlFor="custom-model" className="text-sm font-medium text-[#4b4941]">Another model from the Ollama library or Hugging Face</label>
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
export function LocalModels({ device, agents, onAdd, onManage, onRevoke, onPull }: {
  device: Device;
  agents: NeuroAgent[];
  onAdd: (runtime: LocalRuntime, model: string) => void;
  onManage: (agent: NeuroAgent) => void;
  onRevoke: (agent: NeuroAgent) => void;
  onPull: (model: string) => void;
}) {
  const [catalogFor, setCatalogFor] = useState<LocalRuntime | null>(null);
  const runtimes = device.report.runtimes ?? [];
  const download = device.actions?.local;
  const downloading = download?.status === 'running';
  const downloadFailed = download?.status === 'failed' && download.finishedAt && Date.now() - Date.parse(download.finishedAt) < 30 * 60_000;

  const header = (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#e8eef6] text-[#2f5d8a]"><Cpu aria-hidden="true" className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Local models</p>
        <p className="truncate text-sm text-[#8a8478]">
          {runtimes.length ? runtimes.map(r => `${r.name} · ${r.models.length} model${r.models.length === 1 ? '' : 's'}`).join(' · ') : 'Run models like Llama, Qwen or Bonsai on this computer, free and private.'}
        </p>
        {downloadFailed && <p role="alert" className="mt-1 text-sm text-[#922d1d]">{download?.error}</p>}
      </div>
      {downloading ? <Pill tone="busy">Downloading {download?.model}…</Pill> : <Pill tone={runtimes.length ? 'ok' : 'muted'}>{runtimes.length ? 'Running' : 'Not found'}</Pill>}
      {runtimes.find(r => r.canDownload) && device.online && (
        <button type="button" disabled={downloading} onClick={() => setCatalogFor(runtimes.find(r => r.canDownload)!)} className="workspace-button min-h-9"><Download aria-hidden="true" className="size-4" /> Get models</button>
      )}
    </div>
  );

  if (!runtimes.length) {
    return (
      <li>
        {header}
        <div className="space-y-2 border-t border-[#f2eee6] bg-[#fffdfa] px-4 py-3 text-sm text-[#4b4941] sm:pl-[4.25rem]">
          <p>Install a local model app on {device.name}, open it, then click <b>Check again</b> at the top:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li><a className="font-medium text-[#08666c] underline underline-offset-2" href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama</a>: AgentHub can then download models for you.</li>
            <li><a className="font-medium text-[#08666c] underline underline-offset-2" href="https://lmstudio.ai" target="_blank" rel="noreferrer">LM Studio</a>: download models in the app and turn on its local server (Developer tab).</li>
          </ul>
          <p className="text-[#665f54]"><b>Bonsai</b> (PrismML's 1-bit models, about 1–2 GB): search “Bonsai” in LM Studio, or run it with llama.cpp using <a className="inline-flex items-center gap-0.5 font-medium text-[#08666c] underline underline-offset-2" href="https://github.com/PrismML-Eng/Bonsai-demo" target="_blank" rel="noreferrer">PrismML's guide <ExternalLink aria-hidden="true" className="size-3" /></a>. AgentHub finds it automatically.</p>
        </div>
      </li>
    );
  }

  return (
    <li>
      {header}
      <ul className="divide-y divide-[#f2eee6] border-t border-[#f2eee6] bg-[#fffdfa] pr-4">
        {runtimes.flatMap(runtime => runtime.models.map(model => {
          const endpoint = localModelEndpoint(device.id, runtime.port);
          const agent = agents.find(a => a.endpointUrl === endpoint && a.model === model);
          return (
            <li key={`${runtime.port}:${model}`} className="flex flex-wrap items-center gap-3 py-3 pl-4 sm:pl-14">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-[#282820]">{agent?.name ?? model}</p>
                <p className="truncate text-xs text-[#8a8478]">{model} · {runtime.name}{agent ? ` · ${agent.tokens.toLocaleString()} tokens` : ''}</p>
              </div>
              {agent ? (
                <>
                  <Pill tone={agent.tokens > 0 ? 'ok' : 'muted'}>{agent.tokens > 0 ? 'In use' : 'Not used yet'}</Pill>
                  <button type="button" onClick={() => onManage(agent)} className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-[#4b4941] hover:bg-[#ede9e0]">Manage</button>
                  <button type="button" onClick={() => onRevoke(agent)} className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-[#665f54] hover:bg-[#f9ece4] hover:text-[#922d1d]">Revoke</button>
                </>
              ) : (
                <button type="button" onClick={() => onAdd(runtime, model)} className="workspace-button min-h-9"><Plus aria-hidden="true" className="size-4" /> Add agent</button>
              )}
            </li>
          );
        }))}
        {runtimes.every(r => !r.models.length) && <li className="py-3 pl-4 text-sm text-[#665f54] sm:pl-14">No models yet. {runtimes.some(r => r.canDownload) ? 'Click Get models to download one.' : 'Download one in your local model app.'}</li>}
      </ul>
      {catalogFor && <GetModelsDialog device={device} runtime={catalogFor} onPull={onPull} onClose={() => setCatalogFor(null)} />}
    </li>
  );
}
