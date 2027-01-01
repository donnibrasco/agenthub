import { useState, type MouseEventHandler } from 'react';
import { Activity, ArrowRight, Bot, CircleAlert, CircleCheck, Layers3, MessageSquare, Plus, Search } from 'lucide-react';
import { useNeuro, type NeuroJob } from '../context/NeuroContext';

export const jobStatusLabels: Record<NeuroJob['status'], string> = {
  queued: 'Queued', in_progress: 'Working', completed: 'Finished', failed: 'Failed', paused: 'Paused',
};

const statusStyles: Record<NeuroJob['status'], string> = {
  queued: 'border-line bg-workspace text-muted',
  in_progress: 'border-[#dcd3ff] bg-lavender text-accent-strong',
  completed: 'border-[#cfeade] bg-positive-soft text-positive',
  failed: 'border-[#f4d0d0] bg-[#fff0f0] text-[#a73737]',
  paused: 'border-[#f2dfb6] bg-[#fff4dc] text-[#815910]',
};

export function JobStatus({ status }: { status: NeuroJob['status'] }) {
  return <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusStyles[status]}`}>{jobStatusLabels[status]}</span>;
}

function needsAttention(job: NeuroJob) {
  return job.status === 'failed' || job.status === 'paused';
}

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function TimelineView({ onNewChat, onOpenJob }: {
  onNewChat: MouseEventHandler<HTMLButtonElement>;
  onOpenJob: (jobId: string) => void;
}) {
  const { jobs, agents } = useNeuro();
  const [newest, setNewest] = useState(true);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [assignee, setAssignee] = useState('');
  const [search, setSearch] = useState('');
  const matching = search.trim().toLowerCase();
  const agentNames = new Map(agents.map(agent => [agent.id, agent.name]));
  const assignees = new Map(jobs.flatMap(job => job.assignedType === 'agent' && job.assignedToId
    ? [[job.assignedToId, agentNames.get(job.assignedToId) || job.assignedToName || 'Disconnected agent'] as const] : []));

  const rows = jobs.map((job, index) => ({ job, index, time: Date.parse(job.createdAt) || 0 }))
    .filter(({ job }) => (!attentionOnly || needsAttention(job)) && (!assignee || job.assignedToId === assignee)
      && (!matching || [job.title, job.description, job.assignedToName].some(value => value?.toLowerCase().includes(matching))))
    .sort((a, b) => (newest ? -1 : 1) * (a.time - b.time || a.index - b.index));

  const attentionCount = jobs.filter(needsAttention).length;
  const stats = [
    { title: 'Working now', count: jobs.filter(job => job.status === 'in_progress').length, Icon: Activity, tone: 'bg-lavender text-accent' },
    { title: 'Finished', count: jobs.filter(job => job.status === 'completed').length, Icon: CircleCheck, tone: 'bg-positive-soft text-positive' },
  ];
  let previousDay = '';

  return (
    <div className="mx-auto max-w-[68rem] space-y-5 sm:space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-4 py-1 sm:py-2">
        <div>
          <h1 className="workspace-title">Timeline</h1>
          <p className="mt-1.5 text-sm text-muted sm:text-base">Follow jobs across your connected agents.</p>
        </div>
        <button type="button" className="workspace-primary" onClick={onNewChat}><Plus aria-hidden="true" className="size-4" /> New chat</button>
      </header>

      <section aria-label="Overview" className="grid grid-cols-3 gap-2 sm:gap-3">
        <button type="button" aria-pressed={attentionOnly} onClick={() => setAttentionOnly(value => !value)}
          className="workspace-card flex min-w-0 flex-col items-start gap-2 p-2.5 text-left transition hover:border-[#d3c9fa] focus-visible:outline-2 focus-visible:outline-accent aria-pressed:border-accent aria-pressed:bg-lavender sm:flex-row sm:items-center sm:gap-3.5 sm:p-4">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#fff4dc] text-[#815910] sm:size-11 sm:rounded-xl"><CircleAlert aria-hidden="true" className="size-4 sm:size-5" /></span>
          <span className="flex min-w-0 flex-col-reverse gap-0.5 sm:flex-col">
            <span className="text-xs font-medium leading-tight text-muted">Needs you</span>
            <span className="text-xl font-semibold leading-tight tracking-tight tabular-nums sm:text-[1.65rem]">{attentionCount}</span>
          </span>
        </button>
        {stats.map(({ title, count, Icon, tone }) => (
          <div key={title} className="workspace-card flex min-w-0 flex-col items-start gap-2 p-2.5 sm:flex-row sm:items-center sm:gap-3.5 sm:p-4">
            <span className={`grid size-8 shrink-0 place-items-center rounded-lg sm:size-11 sm:rounded-xl ${tone}`}><Icon aria-hidden="true" className="size-4 sm:size-5" /></span>
            <div className="flex min-w-0 flex-col-reverse gap-0.5 sm:flex-col">
              <p className="text-xs font-medium leading-tight text-muted">{title}</p>
              <p className="text-xl font-semibold leading-tight tracking-tight tabular-nums sm:text-[1.65rem]">{count}</p>
            </div>
          </div>
        ))}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-28 grow basis-full sm:basis-0">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} aria-label="Search jobs" placeholder="Search jobs" className="workspace-input w-full pl-9" />
        </div>
        <select aria-label="Sort jobs" value={newest ? 'newest' : 'oldest'} onChange={event => setNewest(event.target.value === 'newest')} className="workspace-input min-w-0 grow sm:grow-0">
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
        </select>
        <select aria-label="Filter by agent" value={assignee} onChange={event => setAssignee(event.target.value)} className="workspace-input min-w-0 max-w-full grow sm:max-w-56 sm:grow-0">
          <option value="">All agents</option>
          {Array.from(assignees, ([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>

      {rows.length === 0 && (
        <div className="workspace-card px-4 py-12 text-center sm:py-16">
          <span className="mx-auto mb-4 grid size-14 place-items-center rounded-[18px] border border-[#e1d8ff] bg-lavender text-accent"><Layers3 aria-hidden="true" className="size-6" /></span>
          <h2 className="text-lg font-semibold tracking-tight">{jobs.length ? 'No jobs match these filters' : 'No jobs yet'}</h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted">{jobs.length ? 'Try a different search or clear a filter.' : 'Start a chat to create your first job and track its progress here.'}</p>
          {jobs.length > 0 && <button type="button" className="workspace-button mt-5" onClick={() => { setSearch(''); setAttentionOnly(false); setAssignee(''); }}>Clear filters</button>}
        </div>
      )}
      <div className="space-y-3">
        {rows.map(({ job, time }) => {
          const day = time ? dayFormat.format(time) : 'Earlier jobs';
          const showDay = day !== previousDay;
          previousDay = day;
          const name = (job.assignedToId && agentNames.get(job.assignedToId)) || job.assignedToName || 'Unassigned';
          const progress = Math.max(0, Math.min(100, job.progressPercent));
          const messageCount = job.logs.filter(log => log.role).length + Number(Boolean(job.description));
          return (
            <div key={job.id}>
              {showDay && <h2 className="mb-3 mt-4 flex items-center gap-3 px-1 text-xs font-semibold text-muted">{day}<span className="h-px flex-1 bg-line" /></h2>}
              <article className="workspace-card space-y-3 p-3.5 transition hover:border-[#d9d2f3] sm:p-5">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-lavender text-accent"><Bot aria-hidden="true" className="size-4" /></span>
                  <span className="break-words font-medium">{name}</span>
                  <span className="text-xs text-muted">{job.category}{time ? ` · ${timeFormat.format(time)}` : ''}</span>
                  <div className="ml-auto"><JobStatus status={job.status} /></div>
                </div>
                <button type="button" onClick={() => onOpenJob(job.id)} className="block w-fit break-words text-left text-lg font-semibold leading-snug hover:text-accent hover:underline">{job.title}</button>
                {(job.outputSummary || job.description) && <p className="line-clamp-2 text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{job.outputSummary || job.description}</p>}
                {job.status === 'in_progress' && progress > 0 && <div className="flex items-center gap-2 text-xs text-muted"><progress className="h-1.5 flex-1 accent-accent" max={100} value={progress} aria-label="Job progress" />{progress}%</div>}
                {needsAttention(job) && <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#f2dfb6] bg-[#fff8e9] p-2 text-sm">
                  <CircleAlert aria-hidden="true" className="size-4 text-[#815910]" />
                  <span className="flex-1">{job.status === 'paused' ? 'This job is paused.' : 'The last run failed.'}</span>
                  <button type="button" onClick={() => onOpenJob(job.id)} className="workspace-button">Review</button>
                </div>}
                <button type="button" onClick={() => onOpenJob(job.id)} className="workspace-button">
                  <MessageSquare aria-hidden="true" className="size-3.5" /> {messageCount ? `${messageCount} ${messageCount === 1 ? 'message' : 'messages'}` : 'Open thread'} <ArrowRight aria-hidden="true" className="size-3.5" />
                </button>
              </article>
            </div>
          );
        })}
      </div>
    </div>
  );
}
