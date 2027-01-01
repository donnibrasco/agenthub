import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, ArrowUpCircle, Bot, Check, CheckCircle2, Cloud, Copy, Cpu, Info, Laptop, Loader2, MessageSquarePlus, Pencil, Plus, Radar, Sparkles, SquareTerminal, Trash2, X } from 'lucide-react';
import { useNeuro, type NeuroAgent } from '../context/NeuroContext';
import { desktopBridge, deviceAction, isNewer, listDevices, pairDevice, pullModel, removeDevice, setupCommands, type Device, type Harness, type LocalRuntime } from '../lib/devices';
import { LocalModels } from './LocalModels';
import { discoverAgents, discoveryKey, type FoundAgent, type RunningElsewhere } from '../lib/agentDiscovery';
import { isLocalAgentProvider, localAgentEndpoint, localModelEndpoint, parseLocalAgentEndpoint, type ModelProvider } from '../lib/modelConnection';
import { useEscapeKey } from '../lib/useEscapeKey';
import { copyText } from './Markdown';

const HARNESSES: { id: Harness; name: string; provider: ModelProvider; account: string; Icon: typeof Bot; tile: string }[] = [
  { id: 'codex', name: 'Codex', provider: 'Codex CLI', account: 'ChatGPT', Icon: SquareTerminal, tile: 'bg-[#eeeff5] text-[#424a65]' },
  { id: 'claude', name: 'Claude Code', provider: 'Claude Code', account: 'Claude', Icon: Sparkles, tile: 'bg-[#fff0e8] text-[#b85437]' },
];

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric', year: 'numeric' });

function ago(iso?: string | null) {
  const time = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(time)) return '';
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return fullDate.format(time);
}

type Tone = 'ok' | 'warn' | 'muted' | 'busy';
function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  const styles: Record<Tone, string> = {
    ok: 'border-positive/25 bg-positive-soft text-positive',
    warn: 'border-[#b98419]/30 bg-[#fff5dd] text-[#815806]',
    muted: 'border-line bg-workspace text-muted',
    busy: 'border-accent/25 bg-lavender text-accent',
  };
  const Icon = { ok: CheckCircle2, warn: ArrowUpCircle, muted: AlertCircle, busy: Loader2 }[tone];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${styles[tone]}`}>
      <Icon aria-hidden="true" className={`size-3.5 ${tone === 'busy' ? 'motion-safe:animate-spin' : ''}`} /> {children}
    </span>
  );
}

function SectionTitle({ title, children, id }: { title: string; children?: ReactNode; id: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id={id} className="text-xl font-semibold tracking-tight text-ink">{title}</h2>
      {children}
    </div>
  );
}

function ConnectionStat({ Icon, label, value, tone }: { Icon: typeof Bot; label: string; value: string | number; tone: string }) {
  return (
    <div className="workspace-card flex min-w-0 items-center gap-3.5 p-2.5 sm:p-5">
      <span className={`hidden size-10 shrink-0 place-items-center rounded-xl sm:grid ${tone}`}><Icon aria-hidden="true" className="size-5" /></span>
      <div className="min-w-0">
        <dt className="text-xs leading-tight font-medium text-muted sm:text-sm">{label}</dt>
        <dd className="mt-0.5 text-xl leading-tight font-semibold tracking-tight tabular-nums text-ink sm:text-2xl">{value}</dd>
      </div>
    </div>
  );
}

function CloseButton({ onClose, disabled }: { onClose: () => void; disabled?: boolean }) {
  return <button type="button" autoFocus onClick={onClose} disabled={disabled} aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-lavender hover:text-accent disabled:opacity-50"><X aria-hidden="true" className="size-4" /></button>;
}

function CommandBox({ label, command }: { label: string; command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted">{label}</p>
      <div className="flex items-start gap-2 rounded-xl border border-line bg-workspace p-2 pl-3">
        <code className="min-w-0 flex-1 font-mono text-[12.5px] leading-relaxed break-all text-ink">{command}</code>
        <button type="button" onClick={async () => { if (await copyText(command)) { setCopied(true); window.setTimeout(() => setCopied(false), 1500); } }}
          className="workspace-button min-h-8 shrink-0 px-2.5 text-xs">
          {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

/** Pairing: shows the one-time setup command and waits for the computer to connect. */
function AddComputerDialog({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  const [pairing, setPairing] = useState<{ deviceId: string; key: string } | null>(null);
  const [os, setOs] = useState<'unix' | 'windows'>(/Win/i.test(navigator.platform) ? 'windows' : 'unix');
  const [connected, setConnected] = useState<Device | null>(null);
  const [error, setError] = useState('');
  useEscapeKey(true, onClose);

  useEffect(() => { pairDevice().then(setPairing).catch(err => setError(err instanceof Error ? err.message : 'Could not create a setup command.')); }, []);
  useEffect(() => {
    if (!pairing || connected) return;
    const timer = window.setInterval(async () => {
      const device = (await listDevices().catch(() => [])).find(d => d.id === pairing.deviceId);
      if (device?.paired) { setConnected(device); onConnected(); }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [pairing, connected, onConnected]);

  const commands = pairing ? setupCommands(window.location.origin, pairing.key) : null;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="add-computer-title" className="fixed inset-0 z-50 grid place-items-center bg-rail/45 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl space-y-5 overflow-y-auto rounded-2xl border border-line bg-white p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="add-computer-title" className="text-xl font-semibold tracking-tight">Add a computer</h2>
            <p className="mt-1 text-sm text-muted">Codex and Claude Code will run on it with your own sign-in. Jobs from AgentHub run there and stream back here.</p>
          </div>
          <CloseButton onClose={onClose} />
        </div>

        {connected ? (
          <div className="space-y-4">
            <p className="flex items-center gap-2 rounded-2xl border border-positive/25 bg-positive-soft p-4 font-medium text-positive"><CheckCircle2 aria-hidden="true" className="size-5" /> {connected.name} is connected.</p>
            <p className="text-sm text-[#444c65]">Keep the connector window open while you use AgentHub. Next time, start it with <code className="font-mono">{os === 'windows' ? commands!.restartWindows : commands!.restartUnix}</code>.</p>
            <button type="button" onClick={onClose} className="workspace-primary">Done</button>
          </div>
        ) : (
          <>
            <ol className="space-y-4 text-sm text-[#444c65]">
              <li>
                <span className="font-semibold text-ink">1. Make sure Node.js 18 or newer is installed</span> on that computer (from <span className="font-medium">nodejs.org</span>). Codex and Claude Code need it too.
              </li>
              <li className="space-y-2">
                <span className="font-semibold text-ink">2. Run the setup command in a terminal on that computer.</span>
                <div role="group" aria-label="Operating system" className="flex flex-wrap gap-1.5">
                  {(['unix', 'windows'] as const).map(id => (
                    <button key={id} type="button" aria-pressed={os === id} onClick={() => setOs(id)}
                      className={`rounded-lg px-3 py-1 text-xs font-medium transition ${os === id ? 'bg-accent text-white' : 'border border-line text-muted hover:bg-lavender'}`}>
                      {id === 'unix' ? 'macOS / Linux' : 'Windows (PowerShell)'}
                    </button>
                  ))}
                </div>
                {commands ? <CommandBox label="Setup command with this computer’s private key" command={os === 'windows' ? commands.windows : commands.unix} />
                  : !error && <p className="flex items-center gap-2 text-muted"><Loader2 aria-hidden="true" className="size-4 animate-spin" /> Creating a setup command…</p>}
              </li>
              <li><span className="font-semibold text-ink">3. Leave that window open.</span> Then install and sign in to Codex or Claude Code from this page.</li>
            </ol>
            {pairing && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 aria-hidden="true" className="size-4 animate-spin" /> Waiting for the computer to connect…</p>}
          </>
        )}
        {error && <p role="alert" className="text-sm text-[#a4273d]">{error}</p>}
      </div>
    </div>
  );
}

const DISMISSED_KEY = 'agenthub:dismissed-found-agents';
function loadDismissed(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) || '[]')); } catch { return new Set(); }
}

/** Asks before adding agents found on the computers. */
function FoundAgentsDialog({ found, elsewhere, onAdd, onClose }: { found: FoundAgent[]; elsewhere: RunningElsewhere[]; onAdd: (items: FoundAgent[]) => Promise<void>; onClose: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(found.map(f => f.key)));
  const [adding, setAdding] = useState(false);
  useEscapeKey(!adding, onClose);
  const chosen = found.filter(f => picked.has(f.key));
  const toggle = (key: string) => setPicked(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="found-agents-title" className="fixed inset-0 z-50 grid place-items-center bg-rail/45 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl space-y-5 overflow-y-auto rounded-2xl border border-line bg-white p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="found-agents-title" className="text-xl font-semibold tracking-tight">{found.length ? `Add ${found.length === 1 ? 'this agent' : 'these agents'} to AgentHub?` : 'No new agents found'}</h2>
            <p className="mt-1 text-sm text-muted">{found.length
              ? 'AgentHub found them on your computers. The ones you add show up in New chat and run on that computer.'
              : 'Everything AgentHub can run on your computers is already added.'}</p>
          </div>
          <CloseButton onClose={onClose} disabled={adding} />
        </div>
        {found.length > 0 && (
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {found.map(item => (
              <li key={item.key}>
                <label className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-[#f8f9fd]">
                  <input type="checkbox" checked={picked.has(item.key)} onChange={() => toggle(item.key)} disabled={adding} className="size-4 accent-accent" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-ink">{item.title}</p>
                    <p className="truncate text-xs text-[#626c83]">{item.detail}</p>
                  </div>
                  {item.running && <Pill tone="ok">Running</Pill>}
                </label>
              </li>
            ))}
          </ul>
        )}
        {elsewhere.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-muted">Also running</p>
            <ul className="space-y-1 text-sm text-[#444c65]">{elsewhere.map(e => <li key={e.key}><span className="font-medium">{e.title}.</span> {e.detail}</li>)}</ul>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={adding} className="workspace-button">{found.length ? 'Not now' : 'Close'}</button>
          {found.length > 0 && (
            <button type="button" disabled={adding || chosen.length === 0} onClick={async () => { setAdding(true); try { await onAdd(chosen); } finally { setAdding(false); } }} className="workspace-primary">
              {adding ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Plus aria-hidden="true" className="size-4" />} Add {chosen.length === 1 ? '1 agent' : `${chosen.length} agents`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function AgentRow({ agent, device, checkingDevices, onEdit, onRemove }: { agent: NeuroAgent; device?: Device; checkingDevices: boolean; onEdit?: () => void; onRemove: () => void }) {
  const local = isLocalAgentProvider(agent.provider);
  const harness = HARNESSES.find(h => h.provider === agent.provider);
  const Icon = harness?.Icon ?? (local ? Cpu : Cloud);
  const tile = harness?.tile ?? (local ? 'bg-[#eaf2fe] text-[#3562a6]' : 'bg-lavender text-accent');
  const created = agent.createdAt ? Date.parse(agent.createdAt) : NaN;
  const added = Number.isNaN(created) ? agent.date : dateFormat.format(created);
  const inUse = agent.status === 'Active' || agent.tokens > 0;
  let tone: Tone = inUse ? 'ok' : 'muted';
  let status = inUse ? 'In use' : 'Connected';
  if (local && checkingDevices) { tone = 'busy'; status = 'Checking computer'; }
  else if (local && !device) { tone = 'warn'; status = 'Computer missing'; }
  else if (local && !device?.online) { tone = 'muted'; status = 'Computer offline'; }
  const provider = agent.provider === 'OpenAI-Compatible' ? 'OpenAI / Compatible' : agent.provider;
  const details = [provider, agent.model || 'default', device?.name].filter(Boolean).join(' · ');
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4 sm:px-5">
      <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${tile}`}><Icon aria-hidden="true" className="size-5" /></span>
      <div className="min-w-[7rem] flex-1">
        <h3 className="truncate text-sm font-semibold text-ink" title={agent.name}>{agent.name}</h3>
        <p className="mt-1 truncate text-xs text-muted" title={details}>{details}</p>
      </div>
      <p className="hidden min-w-24 text-xs leading-5 text-muted lg:block">
        {added && <span className="block">Added {added}</span>}
        {agent.lastPingAt && ago(agent.lastPingAt) && <span className="block">Used {ago(agent.lastPingAt)}</span>}
      </p>
      <Pill tone={tone}>{status}</Pill>
      <div className="ml-auto flex items-center gap-1">
        {onEdit && <button type="button" onClick={onEdit} aria-label={`Edit ${agent.name}`} className="workspace-button min-h-8 px-2.5 text-xs"><Pencil aria-hidden="true" className="size-3.5" /> Edit</button>}
        <button type="button" onClick={onRemove} aria-label={`Remove ${agent.name}`} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-[#fff0f2] hover:text-[#a4273d] focus-visible:outline-2 focus-visible:outline-[#a4273d]"><Trash2 aria-hidden="true" className="size-3.5" /> Remove</button>
      </div>
    </li>
  );
}

type HarnessAction = 'install' | 'update' | 'login';

function harnessState(device: Device, harness: Harness, submitting?: HarnessAction): { tone: Tone; label: string; actions: HarnessAction[]; ready?: boolean } {
  const report = device.report.harnesses?.[harness];
  const activity = device.report.activity ?? '';
  const name = HARNESSES.find(h => h.id === harness)!.name;
  const pending = device.actions?.[harness];
  if (!device.online) return { tone: 'muted', label: 'Offline', actions: [] };
  const action = submitting ?? (pending?.status === 'running' ? pending.action : undefined);
  if (action || activity.includes(name)) {
    const labels = { install: 'Installing…', update: 'Updating…', login: 'Signing in…', check: 'Checking…', pull: 'Downloading…' };
    return { tone: 'busy', label: action ? labels[action] : activity, actions: [] };
  }
  if (!report?.installed) return { tone: 'muted', label: 'Not installed', actions: ['install'] };
  const updateAvailable = isNewer(report.latest, report.version);
  if (report.signedIn !== true) return { tone: 'warn', label: report.signedIn === false ? 'Not signed in' : 'Sign-in unverified', actions: updateAvailable ? ['update', 'login'] : ['login'] };
  if (updateAvailable) return { tone: 'warn', label: 'Update available', actions: ['update'], ready: true };
  return { tone: 'ok', label: 'Ready', actions: [], ready: true };
}

const actionLabels: Record<HarnessAction, string> = { install: 'Install', update: 'Update', login: 'Sign in' };

export function ConnectionsView({ onNewChat }: { onNewChat: () => void }) {
  const { agents, connectModel, disconnectModel, setEditingModel, setIsConnectModalOpen, refreshWorkspace, searchQuery } = useNeuro();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const devicesRef = useRef<Device[] | null>(null);
  const refreshVersion = useRef(0);
  const appliedRefreshVersion = useRef(0);
  const [loadError, setLoadError] = useState('');
  const [addingComputer, setAddingComputer] = useState(false);
  const [submitting, setSubmitting] = useState<{ key: string; action: HarnessAction } | null>(null);
  const [addingTarget, setAddingTarget] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; button: string; run: () => Promise<void> } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const [notice, setNotice] = useState('');
  const desktop = desktopBridge();
  const [desktopStatus, setDesktopStatus] = useState<{ paired: boolean; state: string; deviceId: string | null } | null>(null);
  const [pairingThis, setPairingThis] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(loadDismissed);
  const [reviewing, setReviewing] = useState<'new' | 'all' | null>(null);
  const [scanning, setScanning] = useState(false);
  useEscapeKey(Boolean(confirm) && !removing, () => setConfirm(null));

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    try {
      const next = await listDevices();
      if (version > appliedRefreshVersion.current) {
        appliedRefreshVersion.current = version;
        devicesRef.current = next;
        setDevices(next);
        setLoadError('');
      }
    } catch (error) {
      if (version > appliedRefreshVersion.current) {
        appliedRefreshVersion.current = version;
        setLoadError(error instanceof Error ? error.message : 'Could not load computers.');
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    let last = Date.now();
    const timer = window.setInterval(() => {
      const busy = devicesRef.current?.some(d => Object.values(d.actions ?? {}).some(a => a?.status === 'running'));
      if (document.visibilityState === 'visible' && Date.now() - last >= (busy ? 2000 : 5000)) { last = Date.now(); void refresh(); }
    }, 1000);
    return () => { window.clearInterval(timer); appliedRefreshVersion.current = refreshVersion.current; };
  }, [refresh]);

  useEffect(() => {
    if (!desktop) return;
    void desktop.getStatus().then(setDesktopStatus).catch(() => setDesktopStatus(null));
    return desktop.onStatus(setDesktopStatus);
  }, [desktop]);

  async function connectThisComputer() {
    if (!desktop) return;
    setPairingThis(true);
    setNotice('');
    try {
      const { deviceId, key } = await pairDevice();
      const result = await desktop.pair(deviceId, key);
      if (!result.ok) throw new Error('The desktop app did not accept the connection.');
      setNotice('The connector is starting. You can install Codex or Claude Code when this computer is online.');
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not connect this computer.');
    } finally {
      setPairingThis(false);
    }
  }

  async function act(device: Device, harness: Harness, action: HarnessAction) {
    if (submitting) return;
    setNotice('');
    setSubmitting({ key: `${device.id}:${harness}`, action });
    try {
      await deviceAction(device.id, action, harness);
      if (action === 'login') setNotice(`Finish signing in to ${HARNESSES.find(h => h.id === harness)!.name} on ${device.name}.`);
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not start that action.');
    } finally {
      setSubmitting(null);
    }
  }

  const localModelAgent = (device: Device, runtime: LocalRuntime, model: string) => connectModel({
    name: `${model} on ${device.name}`, provider: 'Local model', modelId: model,
    endpointUrl: localModelEndpoint(device.id, runtime.port), runtime: 'Local Workstation', category: 'Engineering',
    description: `${model} running in ${runtime.name} on ${device.name}.`,
  });
  const harnessAgent = (device: Device, harness: (typeof HARNESSES)[number]) => connectModel({
    name: `${harness.name} on ${device.name}`, provider: harness.provider, modelId: 'default',
    endpointUrl: localAgentEndpoint(harness.provider, device.id), runtime: 'Local Workstation', category: 'Engineering',
    description: `${harness.name} running on ${device.name} with your ${harness.account} account.`,
  });

  async function addTarget(key: string, label: string, add: () => Promise<void>) {
    if (addingTarget) return;
    setAddingTarget(key);
    setNotice('');
    try {
      await add();
      setNotice(`${label} is ready to use in New chat.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not add the agent.');
    } finally {
      setAddingTarget(null);
    }
  }

  async function downloadModel(device: Device, model: string) {
    try {
      await pullModel(device.id, model);
      setNotice(`Downloading ${model} on ${device.name}. It appears in Local models when it’s ready.`);
      await refresh();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not start the download.');
    }
  }

  const discovery = discoverAgents(devices ?? [], agents);
  const newFound = discovery.found.filter(f => !dismissed.has(f.key));

  function rememberDismissed(keys: string[]) {
    setDismissed(prev => {
      const next = new Set([...prev, ...keys]);
      try { localStorage.setItem(DISMISSED_KEY, JSON.stringify([...next].slice(-500))); } catch { /* private mode */ }
      return next;
    });
  }
  const dismiss = (items: FoundAgent[]) => rememberDismissed(items.map(i => i.key));

  async function addFound(items: FoundAgent[], shown: FoundAgent[]) {
    const failed: string[] = [];
    for (const { add, device, title } of items) {
      try {
        if (add.kind === 'harness') await harnessAgent(device, HARNESSES.find(x => x.id === add.harness)!);
        else await localModelAgent(device, add.runtime, add.model);
      } catch (err) {
        failed.push(`${title} — ${err instanceof Error ? err.message : 'Could not add it.'}`);
      }
    }
    const selectedKeys = new Set(items.map(item => item.key));
    dismiss(shown.filter(item => !selectedKeys.has(item.key)));
    setReviewing(null);
    const added = items.length - failed.length;
    setNotice([added ? `Added ${added} agent${added === 1 ? '' : 's'} to New chat.` : '', ...failed].filter(Boolean).join(' '));
  }

  async function scan() {
    if (scanning) return;
    setNotice('');
    setScanning(true);
    try {
      const online = (devicesRef.current ?? []).filter(d => d.online);
      const results = await Promise.allSettled(online.map(device => deviceAction(device.id, 'check')));
      const requested = online.filter((_, i) => results[i].status === 'fulfilled');
      const failures = online.filter((_, i) => results[i].status === 'rejected').map(device => device.name);
      const pending = new Map(requested.map(device => [device.id, device.reportedAt]));
      for (let attempt = 0; attempt < 20 && pending.size > 0; attempt++) {
        await new Promise(resolve => window.setTimeout(resolve, 1000));
        const latest = await listDevices().catch(() => null);
        for (const [id, reportedAt] of pending) {
          const device = latest?.find(d => d.id === id);
          if (device && device.reportedAt !== reportedAt) pending.delete(id);
        }
      }
      await refresh();
      if (failures.length || pending.size) {
        const names = [...failures, ...requested.filter(device => pending.has(device.id)).map(device => device.name)];
        setNotice(`Could not get a fresh report from ${names.join(', ')}.`);
      }
      setReviewing('all');
    } finally {
      setScanning(false);
    }
  }

  const edit = (agent: NeuroAgent) => { setEditingModel(agent); setIsConnectModalOpen(true); };
  const connectApi = () => { setEditingModel(null); setIsConnectModalOpen(true); };
  const askRemoveAgent = (agent: NeuroAgent) => {
    setRemoveError('');
    setConfirm({
      title: `Remove ${agent.name}?`,
      button: 'Remove agent',
      body: 'This agent will disappear from New chat. Completed jobs stay in your Timeline.',
      run: async () => {
        await disconnectModel(agent.id);
        const key = discoveryKey(agent);
        if (key) rememberDismissed([key]);
        setNotice(`Removed ${agent.name} from AgentHub.`);
      },
    });
  };
  const askRemoveDevice = (device: Device) => {
    setRemoveError('');
    setConfirm({
      title: `Remove ${device.name}?`,
      button: 'Remove computer',
      body: 'AgentHub will disconnect this computer and remove the agents that run on it.',
      run: async () => {
        await removeDevice(device.id);
        await Promise.all([refresh(), refreshWorkspace()]);
        setNotice(`Removed ${device.name} from AgentHub.`);
      },
    });
  };

  const apiCount = agents.filter(agent => !isLocalAgentProvider(agent.provider)).length;
  const onlineCount = devices?.filter(device => device.online).length ?? 0;
  const query = searchQuery.trim().toLowerCase();
  const shownAgents = agents.filter(agent => {
    const device = devices?.find(d => d.id === parseLocalAgentEndpoint(agent.endpointUrl || ''));
    return [agent.name, agent.provider, agent.model, device?.name].filter(Boolean).join(' ').toLowerCase().includes(query);
  });
  return (
    <div className="mx-auto max-w-[1120px] space-y-8 pb-6 sm:space-y-9">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <h1 className="workspace-title">Connections</h1>
          <p className="mt-1.5 text-sm text-muted sm:text-base">Manage your agents, API endpoints, and the computers they run on.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onNewChat} className="workspace-button hidden min-h-10 sm:inline-flex"><MessageSquarePlus aria-hidden="true" className="size-4" /> New chat</button>
          <button type="button" onClick={connectApi} className="workspace-primary"><Plus aria-hidden="true" className="size-4" /> Connect API agent</button>
        </div>
      </header>

      <dl className="grid grid-cols-3 gap-2 sm:gap-3">
        <ConnectionStat Icon={Bot} label="Connected agents" value={agents.length} tone="bg-lavender text-accent" />
        <ConnectionStat Icon={Laptop} label="Computers online" value={devices ? `${onlineCount} / ${devices.length}` : '—'} tone="bg-positive-soft text-positive" />
        <ConnectionStat Icon={Cloud} label="API connections" value={apiCount} tone="bg-[#eaf2fe] text-[#3562a6]" />
      </dl>

      {notice && (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-[#dcd5fb] bg-[#f7f4ff] px-4 py-3 text-sm text-[#444c65]">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
          <p className="min-w-0 flex-1 break-words">{notice}</p>
          <button type="button" onClick={() => setNotice('')} aria-label="Dismiss message" className="text-muted hover:text-ink"><X aria-hidden="true" className="size-4" /></button>
        </div>
      )}

      {newFound.length > 0 && !reviewing && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#dcd5fb] bg-[#f7f4ff] px-4 py-3 sm:px-5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#ece6ff] text-accent"><Radar aria-hidden="true" className="size-5" /></span>
          <div className="min-w-[10rem] flex-1">
            <p className="text-sm font-semibold text-ink">{newFound.length} {newFound.length === 1 ? 'agent' : 'agents'} found on your computers</p>
            <p className="mt-1 truncate text-xs text-muted">{newFound.slice(0, 3).map(f => f.title).join(', ')}{newFound.length > 3 ? `, and ${newFound.length - 3} more` : ''}</p>
          </div>
          <button type="button" onClick={() => dismiss(newFound)} className="workspace-button">Not now</button>
          <button type="button" onClick={() => setReviewing('new')} disabled={Boolean(addingTarget)} className="workspace-primary">Review and add</button>
        </div>
      )}

      <section aria-labelledby="connected-agents-title" className="space-y-3">
        <SectionTitle title="Connected agents" id="connected-agents-title" />
        {shownAgents.length > 0 ? (
          <ul className="workspace-card divide-y divide-line">
            {shownAgents.map(agent => {
              const local = isLocalAgentProvider(agent.provider);
              const deviceId = parseLocalAgentEndpoint(agent.endpointUrl || '');
              const device = devices?.find(d => d.id === deviceId);
              return <AgentRow key={agent.id} agent={agent} device={device} checkingDevices={!devices} onEdit={!local || deviceId ? () => edit(agent) : undefined} onRemove={() => askRemoveAgent(agent)} />;
            })}
          </ul>
        ) : (
          <div className="workspace-card flex items-start gap-4 p-5 sm:items-center sm:p-6">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-lavender text-accent"><Bot aria-hidden="true" className="size-5" /></span>
            <div>
              <p className="text-sm font-semibold text-ink">{query ? 'No matching agents' : 'No agents connected'}</p>
              <p className="mt-1 text-sm text-muted">{query ? 'Try another name, provider, or computer.' : 'Connect an API agent, or add Codex, Claude Code, and local models from a computer below.'}</p>
            </div>
          </div>
        )}
      </section>

      <section aria-labelledby="computers-title" className="space-y-3">
        <SectionTitle title="Computers" id="computers-title">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void scan()} disabled={scanning || !onlineCount || Boolean(addingTarget)} className="workspace-button">
              {scanning ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Radar aria-hidden="true" className="size-4" />} {scanning ? 'Scanning…' : 'Scan for agents'}
            </button>
            <button type="button" onClick={() => setAddingComputer(true)} className="workspace-primary min-h-9"><Plus aria-hidden="true" className="size-4" /> Add a computer</button>
          </div>
        </SectionTitle>
        {desktop && desktopStatus && !desktopStatus.paired && (
          <div className="workspace-card flex flex-wrap items-center gap-4 p-4 sm:px-5">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-lavender text-accent"><Laptop aria-hidden="true" className="size-5" /></span>
            <div className="min-w-[9rem] flex-1">
              <p className="text-sm font-semibold text-ink">Use this computer</p>
              <p className="mt-1 text-sm text-muted">Run Codex and Claude Code in the AgentHub desktop app with your existing sign-in.</p>
            </div>
            <button type="button" onClick={() => void connectThisComputer()} disabled={pairingThis} className="workspace-primary">
              {pairingThis && <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />} {pairingThis ? 'Connecting…' : 'Connect this computer'}
            </button>
          </div>
        )}
        {loadError && <p role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f4cad3] bg-[#fff0f2] px-4 py-3 text-sm text-[#a4273d]">{loadError}<button type="button" onClick={() => void refresh()} className="workspace-button">Retry</button></p>}
        {devices === null ? !loadError && <p role="status" className="workspace-card flex items-center gap-2 p-5 text-sm text-muted"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Loading computers…</p> : devices.length === 0 ? (
          <div className="workspace-card flex items-start gap-4 p-5 sm:items-center sm:p-6">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#eaf2fe] text-[#3562a6]"><Laptop aria-hidden="true" className="size-5" /></span>
            <div>
              <p className="text-sm font-semibold text-ink">No computers connected</p>
              <p className="mt-1 text-sm text-muted">Add a computer to run agents through your ChatGPT or Claude subscription, or use models served locally.</p>
            </div>
          </div>
        ) : devices.map(device => (
          <article key={device.id} className="workspace-card overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 border-b border-line bg-[#f8f9fd] px-4 py-4 sm:px-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-white text-[#474e67]"><Laptop aria-hidden="true" className="size-5" /></span>
              <div className="min-w-[7rem] flex-1">
                <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">{device.name}
                  {desktopStatus?.deviceId === device.id && <span className="rounded-full bg-lavender px-2 py-0.5 text-xs font-medium text-accent">This computer</span>}
                </h3>
                <p className="mt-1 text-xs text-muted">
                  {device.paired ? [device.platform, device.connectorVersion && `Connector v${device.connectorVersion}`, device.report.node && `Node ${device.report.node}`, !device.online && device.lastSeenAt && `Last seen ${ago(device.lastSeenAt)}`].filter(Boolean).join(' · ') : 'Waiting for first connection'}
                </p>
              </div>
              <Pill tone={device.online ? 'ok' : 'muted'}>{device.online ? 'Online' : device.paired ? 'Offline' : 'Setup pending'}</Pill>
              <button type="button" onClick={() => askRemoveDevice(device)} aria-label={`Remove computer ${device.name}`}
                className="grid size-9 place-items-center rounded-lg border border-line bg-white text-muted transition hover:bg-[#fff0f2] hover:text-[#a4273d] focus-visible:outline-2 focus-visible:outline-[#a4273d]"><Trash2 aria-hidden="true" className="size-4" /></button>
            </div>
            {!device.paired ? (
              <p className="px-4 py-4 text-sm text-muted sm:px-5">Run the setup command on this computer to finish pairing it.</p>
            ) : (
              <ul className="divide-y divide-line">
                {HARNESSES.map(harness => {
                  const key = `${device.id}:${harness.id}`;
                  const report = device.report.harnesses?.[harness.id];
                  const state = harnessState(device, harness.id, submitting?.key === key ? submitting.action : undefined);
                  const linked = agents.filter(a => a.provider === harness.provider && parseLocalAgentEndpoint(a.endpointUrl || '') === device.id);
                  const subtitle = report?.installed
                    ? [report.version && `v${report.version}`, report.signedIn && `Signed in with ${harness.account}`, linked.length > 0 && `${linked.length} connected`].filter(Boolean).join(' · ')
                    : (report?.latest ? `Latest available v${report.latest}` : `Runs with your ${harness.account} account`);
                  const last = device.actions?.[harness.id];
                  const recent = Boolean(last?.finishedAt && Date.now() - Date.parse(last.finishedAt) < 30 * 60_000);
                  const updateUnchanged = last?.action === 'update' && last.status === 'done' && recent && state.actions.includes('update') && Date.parse(device.reportedAt ?? '') > Date.parse(last.finishedAt!);
                  return (
                    <li key={harness.id} className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
                      <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${harness.tile}`}><harness.Icon aria-hidden="true" className="size-5" /></span>
                      <div className="min-w-[8rem] flex-1">
                        <p className="text-sm font-semibold text-ink">{harness.name}</p>
                        {subtitle && <p className="mt-1 text-xs text-muted">{subtitle}</p>}
                      </div>
                      <Pill tone={state.tone}>{state.label}</Pill>
                      {state.actions.map(action => (
                        <button key={action} type="button" onClick={() => void act(device, harness.id, action)} disabled={Boolean(submitting)} aria-label={`${actionLabels[action]} ${harness.name} on ${device.name}`} className={action === 'update' ? 'workspace-button' : 'workspace-primary min-h-9'}>
                          {actionLabels[action]}
                        </button>
                      ))}
                      {state.ready && linked.length === 0 && (
                        <button type="button" onClick={() => void addTarget(key, `${harness.name} on ${device.name}`, () => harnessAgent(device, harness))} disabled={Boolean(addingTarget)} aria-label={`Add ${harness.name} agent on ${device.name}`} className="workspace-primary min-h-9">
                          {addingTarget === key ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Plus aria-hidden="true" className="size-4" />} {addingTarget === key ? 'Adding…' : 'Add agent'}
                        </button>
                      )}
                      {last?.status === 'failed' && recent && state.tone !== 'busy' && <p role="alert" className="basis-full break-words rounded-lg bg-[#fff0f2] px-3 py-2 text-xs text-[#a4273d]">{last.error || 'The action did not finish.'}</p>}
                      {updateUnchanged && <p role="status" className="basis-full rounded-lg bg-[#fff5dd] px-3 py-2 text-xs text-[#815806]">The update finished and {harness.name} still reports v{report?.version ?? '?'}. Update the AgentHub app or connector on {device.name}, then try again{harness.id === 'claude' ? <>, or run <code className="font-mono">claude update</code> there</> : ''}.</p>}
                    </li>
                  );
                })}
                <LocalModels device={device}
                  agents={agents.filter(a => a.provider === 'Local model' && parseLocalAgentEndpoint(a.endpointUrl || '') === device.id)}
                  addingTarget={addingTarget}
                  onAdd={(runtime, model) => void addTarget(`${device.id}:local:${runtime.port}:${model}`, `${model} on ${device.name}`, () => localModelAgent(device, runtime, model))}
                  onPull={model => void downloadModel(device, model)} />
              </ul>
            )}
          </article>
        ))}
      </section>

      {reviewing && (() => {
        const shown = reviewing === 'all' ? discovery.found : newFound;
        return <FoundAgentsDialog found={shown} elsewhere={discovery.elsewhere} onAdd={items => addFound(items, shown)}
          onClose={() => { if (reviewing === 'new') dismiss(shown); setReviewing(null); }} />;
      })()}
      {addingComputer && <AddComputerDialog onClose={() => { setAddingComputer(false); void refresh(); }} onConnected={refresh} />}
      {confirm && (
        <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body" className="fixed inset-0 z-50 grid place-items-center bg-rail/45 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-white p-5 shadow-2xl sm:p-6">
            <span className="grid size-11 place-items-center rounded-xl bg-[#fff0f2] text-[#a4273d]"><Trash2 aria-hidden="true" className="size-5" /></span>
            <h2 id="confirm-title" className="text-lg font-semibold tracking-tight">{confirm.title}</h2>
            <p id="confirm-body" className="text-sm text-muted">{confirm.body}</p>
            {removeError && <p role="alert" className="text-sm text-[#a4273d]">{removeError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" autoFocus onClick={() => setConfirm(null)} disabled={removing} className="workspace-button">Cancel</button>
              <button type="button" disabled={removing} onClick={async () => {
                setRemoving(true);
                setRemoveError('');
                try { await confirm.run(); setConfirm(null); }
                catch (error) { setRemoveError(error instanceof Error ? error.message : 'Could not complete the removal.'); }
                finally { setRemoving(false); }
              }} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#a4273d] px-4 text-sm font-medium text-white transition hover:bg-[#861c30] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a4273d] disabled:opacity-60">
                {removing && <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />} {removing ? 'Removing…' : confirm.button}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
