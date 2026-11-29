import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Compass, Copy, Flame, GitFork, Info, RotateCcw, ScanSearch, Search, X } from 'lucide-react';
import { useNeuro } from '../context/NeuroContext';
import {
  buildChartPolylinePoints,
  IMPROVEMENT_FEEDBACK_LIMIT,
  REPOSITORY_LIMIT,
  SIGNAL_KINDS,
  SIGNAL_NOTE_LIMIT,
  type DailySignalPoint,
  type JobSignalInput,
  type SignalKind,
  type SignalPage,
} from '../lib/improvementsEngine';

interface GaugeProps {
  label: string;
  pct: number;
  icon: ReactNode;
  accentBorderClass: string;
  countLabel: string;
}

function SignalArcGauge({
  label,
  pct,
  icon,
  accentBorderClass,
  countLabel,
}: GaugeProps) {
  // Semi-circular arc from (18, 90) to (162, 90) with radius 72 -> circumference = PI * 72 ~= 226.19
  const radius = 72;
  const arcLength = Math.PI * radius;
  const normalizedRatio = Math.max(0, Math.min(pct / 100, 1));
  const filledDash = normalizedRatio * arcLength;
  const gradId = `gauge-grad-${label.toLowerCase()}`;

  return (
    <div className={`flex flex-col pb-4 border-b-2 ${accentBorderClass}`}>
      <div className="flex items-center gap-1.5 text-xs text-[#4b4941] font-medium mb-3">
        <span className="text-[#665f54]">{icon}</span>
        <span>{label}</span>
      </div>

      <div className="relative flex flex-col items-center justify-center py-1">
        <svg
          viewBox="0 0 180 105"
          className="h-26 w-full max-w-44"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="50%" x2="100%" y2="50%">
              <stop offset="0%" stopColor="#3B8C66" />
              <stop offset="52%" stopColor="#C9A243" />
              <stop offset="100%" stopColor="#C85348" />
            </linearGradient>
          </defs>

          {/* Background gradient track */}
          <path
            d="M 18 90 A 72 72 0 0 1 162 90"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="12"
            strokeLinecap="round"
            opacity={0.23}
          />

          {/* Active fill arc when rate > 0 */}
          {pct > 0 && (
            <path
              d="M 18 90 A 72 72 0 0 1 162 90"
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={`${filledDash.toFixed(1)} ${arcLength.toFixed(1)}`}
            />
          )}
        </svg>

        <div className="-mt-9 text-center">
          <div className="text-2xl font-semibold font-mono text-[#282820] tracking-tight">
            {pct.toFixed(1)}%
          </div>
          <div className="text-xs text-[#777064] mt-1 flex items-center justify-center gap-1">
            <span>{countLabel}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function FlowerMarkIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 12C12 9 14.2 6.5 16.5 8C18.5 9.3 16.2 12 12 12ZM12 12C12 9 9.8 6.5 7.5 8C5.5 9.3 7.8 12 12 12ZM12 12C9.5 13 8.5 16.2 10.7 17.3C12.7 18.2 13 15 12 12ZM12 12C14.5 13 15.5 16.2 13.3 17.3C11.3 18.2 11 15 12 12Z"
        fill="currentColor"
      />
      <path d="M12 16.5V21" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

const SIGNALS = {
  correction: { label: 'Corrections', color: '#5b4bb0', border: 'border-[#5b4bb0]/40', Icon: RotateCcw },
  steering: { label: 'Steering', color: '#2f5d8a', border: 'border-[#2f5d8a]/40', Icon: Compass },
  frustration: { label: 'Frustration', color: '#a44e32', border: 'border-[#a44e32]/40', Icon: Flame },
} as const;

type SignalGroup = { repository: string; type: SignalKind };
type Panel = { type: 'reset' | 'feedback' | 'record' | 'setup' | 'clusters' } | { type: 'details'; group?: SignalGroup };
type ProposalFilter = 'pending' | 'applied' | 'dismissed' | 'all';

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'The telemetry request could not be completed.';
}

function newEventId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

function displayTimestamp(value: string) {
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? time.toLocaleString() : value;
}

function ImproveDialog({ title, children, busy, onClose }: {
  title: string;
  children: ReactNode;
  busy: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="improve-dialog-title" onCancel={event => {
      event.preventDefault();
      if (!busy) onClose();
    }} className="workspace-card fixed inset-0 m-auto max-h-[85dvh] w-[min(42rem,calc(100%-2rem))] overflow-y-auto p-5 backdrop:bg-[#26251e]/45">
      <div className="mb-4 flex items-center justify-between gap-3 border-b border-[#e7e2d9] pb-3">
        <h2 id="improve-dialog-title" className="break-words text-lg font-semibold">{title}</h2>
        <button type="button" aria-label="Close dialog" disabled={busy} onClick={onClose} className="workspace-button min-h-8 shrink-0 px-2">
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function SignalDetails({ initial, group }: { initial: SignalPage; group?: SignalGroup }) {
  const { loadImprovementSignals } = useNeuro();
  const [page, setPage] = useState<SignalPage | null>(group ? null : initial);
  const [loading, setLoading] = useState(Boolean(group));
  const [error, setError] = useState('');
  const repository = group?.repository;
  const type = group?.type;

  useEffect(() => {
    if (!repository || !type) return;
    let active = true;
    void loadImprovementSignals({ repository, type }).then(result => {
      if (active) setPage(result);
    }).catch(error => {
      if (active) setError(errorMessage(error));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [loadImprovementSignals, repository, type]);

  async function loadMore() {
    setLoading(true);
    setError('');
    try {
      const result = await loadImprovementSignals({ before: page?.nextSignalCursor ?? undefined, repository, type });
      setPage({
        ...result,
        frictionSignals: [...(page?.frictionSignals ?? []), ...result.frictionSignals],
      });
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3 text-sm">
      {group && <p className="break-words text-[#665f54]">{SIGNALS[group.type].label} in {group.repository}</p>}
      {page && page.frictionSignals.length === 0 && <p className="py-4 text-[#665f54]">No signals recorded in this baseline.</p>}
      {page?.frictionSignals.map(signal => (
        <article key={signal.id} className="space-y-1.5 rounded-xl border border-[#e7e2d9] p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
            <span className="break-all font-semibold" style={{ color: SIGNALS[signal.kind]?.color }}>{SIGNALS[signal.kind]?.label ?? signal.kind}</span>
            <span className="text-[#665f54]">{displayTimestamp(signal.timestamp)}</span>
          </div>
          <p className="whitespace-pre-wrap break-words">{signal.message}</p>
          <p className="break-words text-xs text-[#665f54]">{signal.agentName} · {signal.repository}</p>
          <p className="break-all text-xs text-[#665f54]">{signal.conversationId ? `Conversation ${signal.conversationId}` : 'Conversation ID unavailable'}</p>
        </article>
      ))}
      {error && <p role="alert" className="text-[#922d1d]">{error}</p>}
      {loading && <p role="status" className="text-[#665f54]">Loading signals…</p>}
      {(page?.nextSignalCursor || (error && !page)) && (
        <button type="button" disabled={loading} className="workspace-button" onClick={() => void loadMore()}>
          {page ? 'Load older signals' : 'Try again'}
        </button>
      )}
    </div>
  );
}

function TelemetrySetup() {
  const { loadTelemetryIngestKey } = useNeuro();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endpoint = new URL('/api/telemetry/events', window.location.origin).href;

  async function revealKey() {
    setError('');
    setBusy(true);
    try {
      setKey(await loadTelemetryIngestKey());
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <p>Send JSON to this endpoint from an agent or integration.</p>
      <code className="block break-all rounded-lg bg-[#f2eee6] p-3 text-xs">POST {endpoint}</code>
      <p>Set <code>Content-Type: application/json</code> and send the ingest key in the <code>Authorization: Bearer</code> header. Keep the key in your sender’s secret store.</p>
      {key ? (
        <label className="block space-y-1">
          <span className="font-medium">Ingest key</span>
          <input className="workspace-input w-full font-mono text-xs" value={key} readOnly onFocus={event => event.currentTarget.select()} />
        </label>
      ) : (
        <button className="workspace-button" type="button" disabled={busy} onClick={() => void revealKey()}>{busy ? 'Loading key…' : 'Reveal ingest key'}</button>
      )}
      {error && <p role="alert" className="text-[#922d1d]">{error}</p>}
      <pre className="overflow-auto rounded-xl bg-[#f2eee6] p-3 text-xs">{JSON.stringify({
        type: 'correction',
        repository: 'team/project',
        conversationId: 'session-42',
        eventId: 'event-123',
        agentName: 'My agent',
        message: 'Verify the selected package before editing.',
      }, null, 2)}</pre>
      <p className="text-xs text-[#665f54]">Use a stable repository name, reuse the conversation ID for the same session, and reuse the event ID when retrying. Supported types are correction, steering, frustration, message, and heartbeat.</p>
    </div>
  );
}

function SignalTrend({ days }: { days: DailySignalPoint[] }) {
  const series = { correction: 'correctionsPct', steering: 'steeringPct', frustration: 'frustrationPct' } as const;
  const max = Math.max(1, Math.ceil(Math.max(0, ...days.flatMap(day => SIGNAL_KINDS.map(kind => day[series[kind]])))));
  if (!days.length) return <p className="border-t border-[#e7e2d9] pt-4 text-sm text-[#665f54]">Daily trends will appear as telemetry arrives.</p>;

  return (
    <div className="space-y-2 border-t border-[#e7e2d9] pt-4">
      <h4 className="text-sm font-semibold">Daily signal rates</h4>
      <p className="text-xs text-[#665f54]">Last {days.length} recorded {days.length === 1 ? 'day' : 'days'} · UTC</p>
      {days.length > 1 ? (
        <div className="grid grid-cols-[auto_1fr] gap-x-3 text-xs text-[#665f54]">
          <div className="flex flex-col justify-between text-right tabular-nums">
            <span>{max}%</span><span>{max / 2}%</span><span>0%</span>
          </div>
          <div className="relative flex h-28 items-center border-y border-[#e7e2d9]">
            <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-[#e7e2d9]" />
            <svg viewBox="0 0 640 110" preserveAspectRatio="none" role="img" aria-label="Signal rates by recorded day" className="relative h-full w-full overflow-visible">
              {SIGNAL_KINDS.map(kind => <polyline key={kind} fill="none" stroke={SIGNALS[kind].color} strokeWidth="2" vectorEffect="non-scaling-stroke"
                points={buildChartPolylinePoints(days.map(day => day[series[kind]]), 640, 110, max)} />)}
            </svg>
          </div>
          <div className="col-start-2 flex flex-wrap justify-between gap-x-2 pt-1 font-mono">
            <span>{days[0].dateLabel}</span><span>{days.at(-1)?.dateLabel}</span>
          </div>
        </div>
      ) : <p className="text-xs text-[#665f54]">The trend chart needs telemetry from two days.</p>}
      <details className="text-xs">
        <summary className="cursor-pointer text-[#4b4941]">View daily data</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse text-left tabular-nums">
            <thead><tr>{['UTC date', 'Events', 'Corrections', 'Steering', 'Frustration'].map(label => <th key={label} scope="col" className="p-2 font-medium">{label}</th>)}</tr></thead>
            <tbody>{days.map(day => <tr key={day.dateLabel} className="border-t border-[#e7e2d9]">
              <th scope="row" className="whitespace-nowrap p-2 font-medium">{day.dateLabel}</th>
              <td className="p-2">{day.messageCount}</td>
              {SIGNAL_KINDS.map(kind => <td key={kind} className="p-2">{day[series[kind]].toFixed(1)}%</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export function ImprovementsView() {
  const { improvements, jobs, refreshImprovements, recordJobSignal, resolveImprovement, resetImprovementsBaseline, submitImproveFeedback } = useNeuro();
  const [filter, setFilter] = useState<ProposalFilter>('pending');
  const [selected, setSelected] = useState('');
  const [panel, setPanel] = useState<Panel | null>(null);
  const [busy, setBusy] = useState<string | null>('refresh');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [signal, setSignal] = useState<Omit<JobSignalInput, 'eventId'>>({ type: 'correction', conversationId: '', repository: '', message: '' });
  const feedbackEventId = useRef('');
  const signalEventId = useRef('');

  useEffect(() => {
    let active = true;
    void refreshImprovements().catch(error => {
      if (active) setError(errorMessage(error));
    }).finally(() => {
      if (active) setBusy(null);
    });
    return () => { active = false; };
  }, [refreshImprovements]);

  function openPanel(next: Panel | null) {
    setError('');
    setPanel(next);
  }

  async function runAction(action: string, task: () => Promise<void>, message: string) {
    if (busy) return;
    setBusy(action);
    setNotice('');
    setError('');
    try {
      await task();
      setNotice(message);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  function changeSignal(changes: Partial<typeof signal>) {
    signalEventId.current = '';
    setSignal(current => ({ ...current, ...changes }));
  }

  function submitSignal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    signalEventId.current ||= newEventId();
    void runAction('record', async () => {
      await recordJobSignal({ ...signal, eventId: signalEventId.current });
      changeSignal({ message: '' });
      setPanel(null);
    }, 'Signal recorded.');
  }

  function submitFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    feedbackEventId.current ||= newEventId();
    void runAction('feedback', async () => {
      await submitImproveFeedback(feedback, feedbackEventId.current);
      feedbackEventId.current = '';
      setFeedback('');
      setPanel(null);
    }, 'Feedback saved to this workspace.');
  }

  const allProposals = improvements?.improvementProposals ?? [];
  const proposals = filter === 'all' ? allProposals : allProposals.filter(proposal => proposal.status === filter);
  const proposal = proposals.find(entry => entry.id === selected) ?? proposals[0];
  const clusters = improvements?.signalClusters ?? [];
  const counts = improvements?.signalRates;
  const totalSignals = counts ? counts.correctionsCount + counts.steeringCount + counts.frustrationCount : 0;
  const pending = allProposals.filter(entry => entry.status === 'pending').length;
  const forming = clusters.filter(cluster => cluster.status === 'forming').length;
  const eligibleJobs = jobs.filter(job => job.outputSummary || job.logs.some(log => log.role === 'agent'));
  const active = Boolean(busy);
  const activeSignalJob = eligibleJobs.some(job => job.id === signal.conversationId);
  const baselineId = improvements?.baselineId;

  return (
    <div className="workspace-card flex min-h-[calc(100vh-8.5rem)] flex-col overflow-hidden xl:flex-row">
      <aside className="flex w-full shrink-0 flex-col border-b border-[#e7e2d9] p-5 xl:w-[min(34%,21rem)] xl:border-r xl:border-b-0">
        <h1 className="mt-2 mb-5 text-3xl font-semibold tracking-tight">Improve</h1>
        <div className="flex items-center justify-between border-b border-[#e7e2d9] pb-3 text-xs font-semibold text-[#665f54]">
          <span className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-3.5 rounded bg-[#5b4bb0]" /> IMPROVEMENTS</span>
          <span data-testid="pending-improvements-count" className="font-mono">{improvements ? pending : '—'}</span>
        </div>
        {allProposals.length > 0 && <div role="group" aria-label="Filter proposals" className="flex flex-wrap gap-1 pt-3">
          {(['pending', 'applied', 'dismissed', 'all'] as const).map(option => (
            <button type="button" key={option} aria-pressed={filter === option} onClick={() => setFilter(option)}
              className={`rounded-md px-2 py-1 text-xs font-medium ${filter === option ? 'bg-[#f2eee6]' : 'text-[#665f54] hover:bg-[#faf8f4]'}`}>{option[0].toUpperCase() + option.slice(1)}</button>
          ))}
        </div>}
        {proposals.length ? (
          <ul className="my-4 max-h-[32rem] space-y-2 overflow-y-auto">
            {proposals.map(entry => (
              <li key={entry.id}>
                <button type="button" aria-current={proposal?.id === entry.id ? 'true' : undefined} onClick={() => setSelected(entry.id)}
                  className={`w-full rounded-xl border p-3 text-left text-xs ${proposal?.id === entry.id ? 'border-[#5b4bb0]/40 bg-[#f2eee6]' : 'border-[#e7e2d9] hover:bg-[#faf8f4]'}`}>
                  <span className="flex items-baseline justify-between gap-2 font-medium">
                    <span style={{ color: SIGNALS[entry.kind]?.color }}>{SIGNALS[entry.kind]?.label ?? entry.kind}</span>
                    <span className="capitalize text-[#665f54]">{entry.status}</span>
                  </span>
                  <span className="mt-2 block break-words font-semibold">{entry.title}</span>
                  <span className="mt-1 block break-all text-[#665f54]">{entry.repository}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
          <FlowerMarkIcon className="mb-2 size-7 text-[#5b4bb0]" />
          <p className="text-sm font-semibold">{!improvements ? (busy ? 'Loading improvements…' : 'Improvements unavailable') : allProposals.length ? `No ${filter} proposals` : 'No improvements yet'}</p>
          {improvements && !allProposals.length && <p className="max-w-60 text-xs leading-relaxed text-[#665f54]">A proposal appears after three signals of the same kind in one repository across at least two conversations.</p>}
        </div>}
      </aside>

      <div className="min-w-0 flex-1 space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap gap-2">
          <button type="button" className="workspace-primary min-h-9" disabled={active} onClick={() => openPanel({ type: 'record' })}>Record signal</button>
          <button type="button" className="workspace-button" disabled={active} onClick={() => void runAction('refresh', refreshImprovements, 'Telemetry refreshed.')}>
            <ScanSearch aria-hidden="true" className="size-4" /> {busy === 'refresh' ? 'Refreshing…' : 'Refresh telemetry'}
          </button>
          <button type="button" className="workspace-button" disabled={active || !improvements || (!improvements.totalAnalyzedMessages && !totalSignals && !pending)} onClick={() => openPanel({ type: 'reset' })}>Reset baseline</button>
          <button type="button" className="workspace-button sm:ml-auto" disabled={active} onClick={() => openPanel({ type: 'feedback' })}>Share feedback</button>
        </div>
        {notice && <p role="status" className="rounded-lg border border-[#b9d5c6] bg-[#e9f2eb] px-3 py-2 text-sm text-[#1f6b5f]">{notice}</p>}
        {error && !panel && <p role="alert" className="rounded-lg border border-[#e8c6b6] bg-[#f9ece4] px-3 py-2 text-sm text-[#922d1d]">{error}</p>}

        <section aria-labelledby="improve-overview" className="workspace-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div>
              <h2 id="improve-overview" className="font-semibold">Telemetry overview</h2>
              <p className="text-xs text-[#665f54]">AgentHub job replies and events from connected senders</p>
            </div>
            <button type="button" disabled={active} onClick={() => openPanel({ type: 'setup' })} className="workspace-button">Telemetry setup</button>
          </div>
          {improvements && <div className="grid grid-cols-2 border-t border-[#e7e2d9]">
            <button type="button" disabled={active} className="flex flex-col gap-1 border-r border-[#e7e2d9] px-4 py-3 text-left hover:bg-[#faf8f4] disabled:opacity-60" onClick={() => openPanel({ type: 'details' })}>
              <span className="text-xs font-semibold text-[#665f54]">SIGNALS</span>
              <span className="flex items-center gap-2 text-sm"><Search aria-hidden="true" className="size-4 text-[#216b80]" /><span data-testid="signals-found-count">{totalSignals} found</span></span>
            </button>
            <button type="button" disabled={active} className="flex flex-col gap-1 px-4 py-3 text-left hover:bg-[#faf8f4] disabled:opacity-60" onClick={() => openPanel({ type: 'clusters' })}>
              <span className="text-xs font-semibold text-[#665f54]">CLUSTERS</span>
              <span className="flex items-center gap-2 text-sm"><GitFork aria-hidden="true" className="size-4 text-[#5b4bb0]" /><span data-testid="clusters-forming-count">{forming} forming · {clusters.length - forming} ready</span></span>
            </button>
          </div>}
        </section>

        {proposal && <section aria-labelledby="proposal-title" className="workspace-card space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="break-words font-mono text-xs text-[#665f54]">{proposal.repository} · {proposal.targetFile}</p>
              <h2 id="proposal-title" className="mt-1 break-words font-semibold">{proposal.title}</h2>
              <p className="mt-1 text-xs text-[#665f54]">{proposal.occurrences} signals · {proposal.conversations} conversations · {proposal.status}{proposal.detectedAt ? ` · ${displayTimestamp(proposal.detectedAt)}` : ''}</p>
            </div>
            {proposal.status === 'pending' && <div className="flex flex-wrap gap-2">
              <button type="button" className="workspace-button" disabled={active}
                onClick={() => void runAction('decision', () => resolveImprovement(proposal.id, 'dismissed'), 'Proposal dismissed.')}>Dismiss</button>
              <button type="button" className="workspace-primary min-h-9" disabled={active}
                onClick={() => void runAction('decision', () => resolveImprovement(proposal.id, 'applied'), 'Proposal marked as applied.')}>Mark as applied</button>
            </div>}
          </div>
          <p className="break-words text-sm text-[#665f54]">{proposal.summary}</p>
          {proposal.status === 'pending' && <p className="text-xs text-[#665f54]">Review and edit {proposal.targetFile} in your repository, then mark the proposal as applied.</p>}
          <pre className="whitespace-pre-wrap break-words rounded-lg bg-[#f2eee6] p-3 text-xs leading-relaxed">{proposal.ruleSnippet || proposal.diffAfter}</pre>
          <div className="flex flex-wrap gap-2">
            {clusters.some(cluster => cluster.id === proposal.clusterId || (proposal.status === 'pending' && cluster.kind === proposal.kind && cluster.repository === proposal.repository)) &&
              <button type="button" disabled={active} className="workspace-button" onClick={() => openPanel({ type: 'details', group: { repository: proposal.repository, type: proposal.kind } })}>View evidence</button>}
            <button type="button" className="workspace-button" disabled={active} onClick={() => void runAction('copy', async () => {
              if (!navigator.clipboard) throw new Error('Clipboard access is unavailable. You can select and copy the suggested rule.');
              await navigator.clipboard.writeText(proposal.ruleSnippet || proposal.diffAfter);
            }, 'Rule copied.')}><Copy aria-hidden="true" className="size-4" /> Copy rule</button>
          </div>
        </section>}

        {improvements && counts && <section aria-labelledby="signal-rates" className="workspace-card space-y-4 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 id="signal-rates" className="font-semibold">Signal rates</h2>
              <p className="text-xs text-[#665f54]">Share of {improvements.totalAnalyzedMessages.toLocaleString()} recorded telemetry events</p>
            </div>
            <button type="button" disabled={active} onClick={() => openPanel({ type: 'details' })} className="workspace-button">
              <Info aria-hidden="true" className="size-4" /> View details
            </button>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {([
              ['correction', counts.correctionsPct, counts.correctionsCount],
              ['steering', counts.steeringPct, counts.steeringCount],
              ['frustration', counts.frustrationPct, counts.frustrationCount],
            ] as const).map(([kind, pct, count]) => {
              const { label, Icon, border, color } = SIGNALS[kind];
              return <SignalArcGauge key={kind} label={label} pct={pct} icon={<Icon aria-hidden="true" className="size-4" style={{ color }} />} accentBorderClass={border} countLabel={`${count.toLocaleString()} recorded`} />;
            })}
          </div>
          <SignalTrend days={improvements.dailySignalSeries} />
        </section>}
      </div>

      {panel && <ImproveDialog key={panel.type} title={{
        reset: 'Reset telemetry baseline', feedback: 'Share feedback', record: 'Record a friction signal',
        setup: 'Telemetry setup', clusters: 'Signal clusters', details: panel.type === 'details' && panel.group ? 'Proposal evidence' : 'Signal details',
      }[panel.type]} busy={active} onClose={() => openPanel(null)}>
        {error && <p role="alert" className="mb-3 text-sm text-[#922d1d]">{error}</p>}
        {panel.type === 'details' && improvements && <SignalDetails key={panel.group ? JSON.stringify(panel.group) : 'all'} initial={improvements} group={panel.group} />}
        {panel.type === 'clusters' && (
          clusters.length ? <ul className="space-y-2">{clusters.map(cluster => (
            <li key={cluster.id} className="rounded-lg border border-[#e7e2d9] p-3 text-sm">
              <span className="block break-words font-medium">{cluster.title}</span>
              <span className="text-xs capitalize text-[#665f54]">{cluster.status} · {cluster.occurrences} signals · {cluster.conversationCount} conversations</span>
              {cluster.repository && <button type="button" className="ml-2 text-xs font-medium text-[#08666c] underline"
                onClick={() => openPanel({ type: 'details', group: { repository: cluster.repository!, type: cluster.kind } })}>View signals</button>}
            </li>
          ))}</ul> : <p className="text-sm text-[#665f54]">Clusters appear when signals are recorded for a repository.</p>
        )}
        {panel.type === 'setup' && <TelemetrySetup />}
        {panel.type === 'reset' && <div className="space-y-4">
          <p className="text-sm">This permanently deletes the current baseline’s signals and daily rates and dismisses pending proposals. Proposal and feedback history are retained.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="workspace-button" disabled={active} onClick={() => openPanel(null)}>Cancel</button>
            <button type="button" className="workspace-primary bg-[#922d1d] hover:bg-[#76291d]" disabled={active || !baselineId}
              onClick={() => void runAction('reset', async () => {
                if (!baselineId) return;
                await resetImprovementsBaseline(baselineId);
                setFilter('pending');
                setSelected('');
                setPanel(null);
              }, 'Telemetry baseline reset.')}>{busy === 'reset' ? 'Resetting…' : 'Reset baseline'}</button>
          </div>
        </div>}
        {panel.type === 'feedback' && <form className="space-y-3" onSubmit={submitFeedback}>
          <p className="text-sm text-[#665f54]">Feedback is saved to this workspace.</p>
          <label className="block space-y-1 text-sm font-medium">
            <span>Your feedback</span>
            <textarea className="workspace-input block w-full" rows={5} required maxLength={IMPROVEMENT_FEEDBACK_LIMIT} value={feedback}
              onChange={event => { feedbackEventId.current = ''; setFeedback(event.target.value); }} disabled={active} />
          </label>
          <button type="submit" className="workspace-primary" disabled={active || !feedback.trim()}>{busy === 'feedback' ? 'Saving…' : 'Save feedback'}</button>
          {Boolean(improvements?.feedbackLog.length) && <details className="border-t border-[#e7e2d9] pt-3 text-sm">
            <summary className="cursor-pointer">Recent workspace feedback</summary>
            <ul className="mt-2 space-y-2">
              {improvements?.feedbackLog.map(entry => <li key={entry.id} className="rounded-lg border border-[#e7e2d9] p-3">
                <p className="whitespace-pre-wrap break-words">{entry.text}</p>
                <p className="mt-1 text-xs text-[#665f54]">{displayTimestamp(entry.submittedAt)}</p>
              </li>)}
            </ul>
          </details>}
        </form>}
        {panel.type === 'record' && (eligibleJobs.length ? <form className="space-y-3 text-sm" onSubmit={submitSignal}>
          <label className="block space-y-1 font-medium">
            <span>Job conversation</span>
            <select className="workspace-input block w-full" value={signal.conversationId} required disabled={active}
              onChange={event => changeSignal({ conversationId: event.target.value })}>
              <option value="">Select a job</option>
              {eligibleJobs.map(job => <option key={job.id} value={job.id}>{job.title} · {displayTimestamp(job.createdAt)}</option>)}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block min-w-0 space-y-1 font-medium">
              <span>Repository</span>
              <input className="workspace-input block w-full" placeholder="team/project" required value={signal.repository} maxLength={REPOSITORY_LIMIT}
                disabled={active} onChange={event => changeSignal({ repository: event.target.value })} />
            </label>
            <label className="block space-y-1 font-medium">
              <span>Signal type</span>
              <select className="workspace-input block w-full" value={signal.type} disabled={active} onChange={event => changeSignal({ type: event.target.value as SignalKind })}>
                {SIGNAL_KINDS.map(kind => <option key={kind} value={kind}>{kind[0].toUpperCase() + kind.slice(1)}</option>)}
              </select>
            </label>
          </div>
          <label className="block space-y-1 font-medium">
            <span>What happened?</span>
            <textarea className="workspace-input block w-full" rows={4} required maxLength={SIGNAL_NOTE_LIMIT} value={signal.message}
              disabled={active} onChange={event => changeSignal({ message: event.target.value })} />
          </label>
          <button type="submit" className="workspace-primary" disabled={active || !activeSignalJob || !signal.repository.trim() || !signal.message.trim()}>
            {busy === 'record' ? 'Recording…' : 'Record signal'}
          </button>
        </form> : <div className="space-y-3 text-sm">
          <p>Run a job and wait for an agent reply to record a signal here.</p>
          <button type="button" className="workspace-button" onClick={() => openPanel({ type: 'setup' })}>Set up an external sender</button>
        </div>)}
      </ImproveDialog>}
    </div>
  );
}
