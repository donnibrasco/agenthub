import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type MouseEventHandler } from 'react';
import { isRunnableAgent } from '../lib/modelConnection';
import { submitOnEnter } from '../lib/submitOnEnter';
import { desktopBridge, listDevices, pairDevice, type Device } from '../lib/devices';
import { isLocalAgentProvider, parseLocalAgentEndpoint, parseLocalModelPort } from '../lib/modelConnection';
import { ArrowRight, Bot, Code2, FileText, Laptop, ListChecks, Loader2, MessageSquare, Paperclip, Plug, Plus, Search, SquarePen, Upload } from 'lucide-react';
import { AttachmentTray, useAttachments } from './AttachmentTray';
import { useNeuro, type NeuroAgent, type NeuroJob } from '../context/NeuroContext';

const ideas = [
  { icon: Search, title: 'Research and compare', prompt: 'Compare the available options and summarize the trade-offs in a table.' },
  { icon: ListChecks, title: 'Build a checklist', prompt: 'Turn these notes into a prioritized checklist with owners and next steps.' },
  { icon: FileText, title: 'Draft outreach', prompt: 'Draft a short outreach message for me to review.' },
  { icon: Code2, title: 'Build a small tool', prompt: 'Design a small tool and explain how to implement it.' },
];
const categories: NeuroJob['category'][] = ['Engineering', 'Communication', 'Design', 'Search', 'DataOps'];

const OTHER = '__other__';

/** Models to offer for an agent in New chat (its own model first). */
function modelChoicesFor(agent: NeuroAgent | undefined, devices: Device[]): { value: string; label: string }[] {
  if (!agent) return [];
  let options: { value: string; label: string }[];
  if (agent.provider === 'Codex CLI') {
    options = [{ value: 'default', label: 'Codex default' }, { value: 'gpt-6.2-sol', label: 'gpt-6.2-sol (ChatGPT plans)' }];
  } else if (agent.provider === 'Claude Code') {
    options = [{ value: 'default', label: 'Claude default' }, { value: 'sonnet', label: 'Sonnet' }, { value: 'opus', label: 'Opus' }, { value: 'haiku', label: 'Haiku (fastest)' }];
  } else if (agent.provider === 'Local model') {
    const deviceId = parseLocalAgentEndpoint(agent.endpointUrl || '');
    const port = parseLocalModelPort(agent.endpointUrl || '');
    const runtime = devices.find(d => d.id === deviceId)?.report.runtimes?.find(r => r.port === port);
    options = (runtime?.models ?? []).map(m => ({ value: m, label: m }));
  } else {
    options = [];
  }
  if (agent.model && !options.some(o => o.value === agent.model)) options.unshift({ value: agent.model, label: agent.model });
  return options;
}

export function NewJobView({ onStarted, onAskCodex, onManageConnections }: {
  onStarted: (id: string, run: boolean) => void;
  onAskCodex: MouseEventHandler<HTMLButtonElement>;
  onManageConnections: () => void;
}) {
  const { agents, createJob, refreshWorkspace } = useNeuro();
  useEffect(() => { void refreshWorkspace(); }, [refreshWorkspace]);
  const [draft, setDraft] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [category, setCategory] = useState<NeuroJob['category']>('Engineering');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const attachments = useAttachments();
  const hasContent = Boolean(draft.trim() || attachments.readyIds.length);
  const agent = agents.find(item => item.id === selected);
  useEffect(() => { if (selected && !agents.some(a => a.id === selected)) setSelected(null); }, [agents, selected]);
  const [modelChoice, setModelChoice] = useState('');
  const [customModel, setCustomModel] = useState('');
  const [devices, setDevices] = useState<Device[]>([]);
  // Local models can switch to another model on the same computer, so load what each computer has.
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  useEffect(() => { if (agents.some(a => isLocalAgentProvider(a.provider))) listDevices().then(list => { setDevices(list); setDevicesLoaded(true); }).catch(() => {}); }, [agents]);
  const modelOptions = useMemo(() => modelChoicesFor(agent, devices), [agent, devices]);
  useEffect(() => { setModelChoice(agent?.model || 'default'); setCustomModel(''); }, [agent?.id, agent?.model]);
  const chosenModel = modelChoice === OTHER ? customModel.trim() : modelChoice;
  // Inside the desktop app: which computer this is, so its own agents come first.
  const desktop = desktopBridge();
  const [desktopStatus, setDesktopStatus] = useState<{ paired: boolean; deviceId: string | null } | null>(null);
  const [connecting, setConnecting] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    void desktop.getStatus().then(status => status && setDesktopStatus(status));
    return desktop.onStatus(status => setDesktopStatus(status));
  }, [desktop]);
  useEffect(() => { if (desktop) listDevices().then(list => { setDevices(list); setDevicesLoaded(true); }).catch(() => {}); }, [desktop, desktopStatus?.deviceId]);

  // Group agents by where they run. Agents on removed or offline computers can't run now, so they aren't offered.
  const deviceOf = (a: NeuroAgent) => devices.find(d => d.id === parseLocalAgentEndpoint(a.endpointUrl || ''));
  const runnable = agents.filter(isRunnableAgent);
  const groups = [
    { title: 'This computer', items: runnable.filter(a => isLocalAgentProvider(a.provider) && desktopStatus?.deviceId && deviceOf(a)?.id === desktopStatus.deviceId && deviceOf(a)?.online) },
    { title: desktopStatus?.deviceId ? 'Your other computers' : 'Your computers', items: runnable.filter(a => isLocalAgentProvider(a.provider) && (!devicesLoaded || (deviceOf(a)?.online && deviceOf(a)?.id !== desktopStatus?.deviceId))) },
    { title: 'Cloud & API', items: runnable.filter(a => !isLocalAgentProvider(a.provider)) },
  ].filter(g => g.items.length);
  const hiddenOffline = devicesLoaded ? runnable.filter(a => isLocalAgentProvider(a.provider) && deviceOf(a) && !deviceOf(a)!.online).length : 0;
  const connected = groups.flatMap(g => g.items);
  const thisComputerMissing = Boolean(desktop && desktopStatus && !desktopStatus.paired);

  async function connectThisComputer() {
    if (!desktop) return;
    setConnecting(true);
    setError('');
    try {
      const { deviceId, key } = await pairDevice();
      if (!(await desktop.pair(deviceId, key)).ok) throw new Error('The desktop app did not accept the connection.');
      // Connections shows the computer's available agents once its connector reports in.
      window.setTimeout(() => { void refreshWorkspace(); listDevices().then(setDevices).catch(() => {}); }, 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect this computer.');
    } finally {
      setConnecting(false);
    }
  }

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!hasContent || busy || attachments.uploading) return;
    setBusy(true);
    setError('');
    try {
      const names = attachments.files.flatMap(item => (item.attachment ? [item.attachment.name] : []));
      const description = draft.trim() || 'Please review the attached files.';
      const headline = draft.trim() ? description.split('\n', 1)[0] : `Review ${names.length === 1 ? names[0] : `${names.length} attached files`}`;
      const title = headline.length > 90 ? `${headline.slice(0, 87)}…` : headline;
      const id = await createJob({
        title, description, category,
        assignedType: agent ? 'agent' : 'unassigned',
        assignedToId: agent?.id,
        assignedToName: agent?.name,
        modelOverride: agent && chosenModel && chosenModel !== agent.model ? chosenModel : undefined,
        attachmentIds: attachments.readyIds,
      });
      if (!id) throw new Error('Could not create the job. Try again.');
      attachments.clear();
      onStarted(id, Boolean(agent));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the job.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[48rem] space-y-6 sm:py-5">
      <header className="space-y-2.5 text-center">
        <span className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl border border-[#e1d8ff] bg-lavender text-accent"><SquarePen aria-hidden="true" className="size-5" /></span>
        <h1 className="workspace-title">What should the agent do?</h1>
        <p className="text-sm text-muted sm:text-base">Describe a job and follow its progress from your Timeline.</p>
      </header>
      <form onSubmit={event => void start(event)}
        onDragEnter={(event: DragEvent) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true); } }}
        onDragOver={(event: DragEvent) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
        onDragLeave={(event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
        onDrop={(event: DragEvent) => { if (event.dataTransfer.files.length) { event.preventDefault(); attachments.add(event.dataTransfer.files); } setDragging(false); }}
        className="workspace-card relative space-y-5 p-3.5 focus-within:border-[#d3c9fa] focus-within:ring-4 focus-within:ring-lavender sm:p-5">
        {dragging && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl border-2 border-dashed border-accent bg-lavender/95">
            <p className="flex items-center gap-2 text-base font-medium text-accent"><Upload className="size-5" /> Drop files to attach</p>
          </div>
        )}
        <label className="sr-only" htmlFor="job-description">Job description</label>
        <textarea id="job-description" rows={4} maxLength={8000} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (attachments.readyIds.length && !draft.trim() && event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); return; } submitOnEnter(event); }}
          onPaste={event => { if (event.clipboardData.files.length) { event.preventDefault(); attachments.add(event.clipboardData.files); } }}
          placeholder="Describe the work you need done…" className="min-h-28 w-full resize-y rounded-lg border border-line bg-workspace p-3 text-base outline-none placeholder:text-subtle focus-visible:border-[#c5b7f9]" />
        <AttachmentTray files={attachments.files} onRemove={attachments.remove} />
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium text-muted">Who should do it?</legend>
          {thisComputerMissing && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl border border-[#cfc4fa] bg-positive-soft p-3">
              <Laptop aria-hidden="true" className="size-5 shrink-0 text-accent" />
              <p className="min-w-0 flex-1 text-sm text-ink"><b className="font-semibold">Use Codex, Claude Code and local models on this computer.</b> <span className="text-muted">It isn't connected to AgentHub yet.</span></p>
              <button type="button" onClick={() => void connectThisComputer()} disabled={connecting} className="workspace-primary min-h-9">
                {connecting ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Plus aria-hidden="true" className="size-4" />} Connect this computer
              </button>
            </div>
          )}
          {groups.map(group => (
            <div key={group.title} className="space-y-1.5">
              {groups.length > 1 && <p className="text-xs font-medium text-subtle">{group.title}</p>}
              <div className="flex flex-wrap gap-2">
                {group.items.map(item => (
                  <label key={item.id} title={deviceOf(item) ? `Runs on ${deviceOf(item)!.name}` : undefined}
                    className="workspace-button cursor-pointer rounded-full has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-white has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent">
                    <input className="sr-only" type="radio" name="job-agent" value={item.id} checked={agent?.id === item.id} onChange={() => setSelected(item.id)} />
                    <Bot aria-hidden="true" className="size-4" /> {item.name}
                  </label>
                ))}
              </div>
            </div>
          ))}
          {hiddenOffline > 0 && <p className="text-xs text-subtle">{hiddenOffline} agent{hiddenOffline === 1 ? '' : 's'} on offline computers hidden. Open AgentHub on that computer to use {hiddenOffline === 1 ? 'it' : 'them'}.</p>}
          <div className="flex flex-wrap gap-2">
            <label className="workspace-button cursor-pointer rounded-full has-[:checked]:border-accent has-[:checked]:bg-lavender has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent">
              <input className="sr-only" type="radio" name="job-agent" value="" checked={!agent} onChange={() => setSelected(null)} />
              Assign later
            </label>
          </div>
          {agent ? (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-sm">
              <label htmlFor="job-model" className="text-muted">Model</label>
              <select id="job-model" className="workspace-input min-h-8 py-1" value={modelChoice} onChange={event => setModelChoice(event.target.value)}>
                {modelOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                <option value={OTHER}>Other…</option>
              </select>
              {modelChoice === OTHER && (
                <input aria-label="Model name" value={customModel} onChange={event => setCustomModel(event.target.value)} placeholder="Model name" spellCheck={false}
                  className="workspace-input min-h-8 w-48 py-1 font-mono text-sm" />
              )}
              <span className="text-xs text-subtle">{agent.provider === 'OpenAI-Compatible' ? 'OpenAI / Compatible' : agent.provider}</span>
            </div>
          ) : <p className="text-xs text-muted">The job will be saved to your queue.</p>}
        </fieldset>
        {error && <p role="alert" className="text-sm text-[#922d1d]">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <input ref={fileInput} type="file" multiple hidden onChange={event => { if (event.target.files?.length) attachments.add(event.target.files); event.target.value = ''; }} />
          <button type="button" onClick={() => fileInput.current?.click()} aria-label="Attach files" title="Attach images, videos or files"
            className="grid size-10 place-items-center rounded-full border border-[#dfe3ef] text-muted transition hover:bg-[#eaedf6] hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <Paperclip aria-hidden="true" className="size-4.5" />
          </button>
          <select aria-label="Job category" className="workspace-input" value={category} onChange={event => setCategory(event.target.value as NeuroJob['category'])}>
            {categories.map(option => <option key={option}>{option}</option>)}
          </select>
          <button type="submit" disabled={!hasContent || busy || attachments.uploading} className="workspace-primary ml-auto">
            {attachments.uploading ? 'Uploading…' : busy ? 'Creating…' : agent ? 'Start job' : 'Queue job'} <ArrowRight aria-hidden="true" className="size-4" />
          </button>
        </div>
      </form>
      <section aria-labelledby="job-ideas-title">
        <h2 id="job-ideas-title" className="mb-2.5 text-sm font-semibold text-ink">Job ideas</h2>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {ideas.map(({ icon: Icon, title, prompt }) => <button key={title} type="button" onClick={() => setDraft(prompt)}
            className="workspace-card group flex items-start gap-3 p-3.5 text-left transition hover:border-[#d3c9fa] focus-visible:outline-2 focus-visible:outline-accent">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-lavender text-accent"><Icon aria-hidden="true" className="size-4" /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{title}</span><span className="mt-0.5 block text-xs leading-relaxed text-muted">{prompt}</span></span>
            <ArrowRight aria-hidden="true" className="mt-0.5 hidden size-4 shrink-0 text-subtle group-hover:text-accent sm:block" />
          </button>)}
        </div>
      </section>
      <div className="flex flex-wrap justify-center gap-2">
        {!connected.length && <button type="button" className="workspace-button" onClick={onManageConnections}><Plug aria-hidden="true" className="size-4" /> Connect an agent</button>}
        <button type="button" className="workspace-button" onClick={onAskCodex}><MessageSquare aria-hidden="true" className="size-4" /> Ask Codex</button>
      </div>
    </div>
  );
}
