import { useState } from 'react';
import { Activity, ArrowRight, Bot, ChevronDown, Database, ListTodo, Plug, Plus, Sparkles, SquareTerminal } from 'lucide-react';
import { useNeuro } from '../context/NeuroContext';
import { Markdown } from './Markdown';

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const fullDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function formatWhen(createdAt: string | undefined, fallback: string) {
  const time = createdAt ? Date.parse(createdAt) : NaN;
  if (Number.isNaN(time)) return fallback;
  const minutes = Math.round((time - Date.now()) / 60000);
  if (minutes > -1) return 'Just now';
  if (minutes > -60) return relative.format(minutes, 'minute');
  if (minutes > -60 * 24) return relative.format(Math.round(minutes / 60), 'hour');
  return fullDate.format(time);
}

export function DashboardView({ onManageConnections }: { onManageConnections: () => void }) {
  const { agents, activities, jobs, searchQuery, setActiveLaunchAgent, setIsConnectModalOpen, setEditingModel } = useNeuro();
  const [selectedActivity, setSelectedActivity] = useState<string | null>(null);

  const query = searchQuery.trim().toLowerCase();
  const visibleAgents = agents.filter(agent =>
    [agent.name, agent.description, agent.model, agent.provider].some(value => value?.toLowerCase().includes(query))
  );
  const visibleActivities = activities.filter(activity =>
    [activity.title, activity.snippet, activity.modelTag].some(value => value.toLowerCase().includes(query))
  );
  const stats = [
    { label: 'Connected agents', count: agents.length, Icon: Bot, tone: 'bg-lavender text-accent' },
    { label: 'Active agents', count: agents.filter(agent => agent.status === 'Active').length, Icon: Activity, tone: 'bg-positive-soft text-positive' },
    { label: 'Open jobs', count: jobs.filter(job => job.status === 'queued' || job.status === 'in_progress').length, Icon: ListTodo, tone: 'bg-[#eaf0ff] text-[#3557b8]' },
    { label: 'Reported tokens', count: agents.reduce((sum, agent) => sum + agent.tokens, 0), Icon: Database, tone: 'bg-[#fff1e9] text-[#9b502d]' },
  ];

  return (
    <div className="space-y-7 sm:space-y-8">
      <header className="relative isolate flex min-h-52 items-center overflow-hidden rounded-3xl bg-[#23213f] bg-linear-to-br from-[#23213f] via-[#302556] to-[#4b33a8] px-5 py-7 text-white sm:px-8 sm:py-9 lg:px-10">
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 -z-10 hidden w-[56%] overflow-hidden sm:block">
          <div className="absolute inset-0 bg-[radial-gradient(circle,#d2bfff45_1px,transparent_1px)] bg-size-[17px_17px] mask-[linear-gradient(to_right,transparent,black_45%)]" />
          <div className="absolute top-1/2 right-[12%] size-64 translate-y-[-50%] rounded-full border border-white/15 bg-[#b6a2ff]/10 shadow-[inset_0_0_55px_#b8a2ff35,0_0_80px_#a188ff45]" />
          <div className="absolute top-1/2 right-[12%] size-64 translate-y-[-50%] rotate-[-28deg] scale-x-[1.3] scale-y-[0.38] rounded-full border border-white/40" />
          <div className="absolute top-[15%] right-[21%] size-2 rounded-full bg-[#ddccff] shadow-[0_0_18px_#ddccff]" />
          <div className="absolute bottom-[18%] right-[43%] size-1.5 rounded-full bg-[#ddccff] shadow-[0_0_12px_#ddccff]" />
        </div>
        <div className="min-w-0 sm:max-w-[67%]">
          <h1 className="text-[1.75rem] font-semibold leading-tight tracking-[-0.045em] sm:text-[2.4rem] lg:text-[2.65rem]">Workspace overview</h1>
          <p className="mt-2 max-w-md text-sm leading-6 text-[#e1d9fa]">Monitor connected agents, run prompts, and review recent activity.</p>
          <button type="button" onClick={onManageConnections}
            className="mt-5 inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-white px-3.5 py-2 text-sm font-semibold text-[#4b33a8] shadow-sm transition hover:bg-lavender focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            <Plug aria-hidden="true" className="size-4 shrink-0" /> Manage connections <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
          </button>
        </div>
      </header>

      <dl aria-label="Workspace metrics" className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {stats.map(({ label, count, Icon, tone }) => (
          <div key={label} className="workspace-card flex min-w-0 flex-col items-start gap-3 p-3.5 sm:flex-row sm:items-center sm:p-4">
            <span className={`grid size-9 shrink-0 place-items-center rounded-xl sm:size-10 ${tone}`}><Icon aria-hidden="true" className="size-[1.125rem]" /></span>
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted sm:text-[0.8125rem]">{label}</dt>
              <dd className="mt-0.5 text-xl leading-tight font-semibold tracking-[-0.04em] tabular-nums [overflow-wrap:anywhere] text-ink sm:text-2xl">{count.toLocaleString()}</dd>
            </div>
          </div>
        ))}
      </dl>

      <div className="grid min-w-0 grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section aria-labelledby="dashboard-agents-title" className="min-w-0 space-y-3.5">
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-2.5">
            <h2 id="dashboard-agents-title" className="text-lg font-semibold tracking-[-0.025em]">Connected agents</h2>
            <button type="button" onClick={() => { setEditingModel(null); setIsConnectModalOpen(true); }} className="workspace-button">
              <Plus aria-hidden="true" className="size-4" /> Connect API agent
            </button>
          </div>
          {visibleAgents.length === 0 && (
            <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#d9dce9] bg-white/60 px-5 py-7 text-center">
              <span className="grid size-10 place-items-center rounded-xl bg-lavender text-accent"><Bot aria-hidden="true" className="size-5" /></span>
              <p className="mt-1 text-sm font-semibold">{agents.length ? 'No matching agents' : 'No connected agents yet'}</p>
              <p className="max-w-xs text-sm text-muted">{agents.length ? 'Try another name, provider, or model.' : 'Connect an agent to start running prompts.'}</p>
            </div>
          )}
          {visibleAgents.map(agent => {
            const Icon = agent.provider === 'Claude Code' || agent.provider === 'Anthropic' ? Sparkles : agent.provider === 'Codex CLI' ? SquareTerminal : Bot;
            const statusTone = { Active: 'bg-positive-soft text-positive', Idle: 'bg-[#f1f3f8] text-muted', Syncing: 'bg-[#eaf0ff] text-[#3557b8]' }[agent.status];
            return (
              <article key={agent.id} className="workspace-card overflow-hidden">
                <div className="flex items-start gap-2.5 px-4 py-4 sm:gap-3 sm:px-5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-lavender text-accent sm:size-10"><Icon aria-hidden="true" className="size-[1.125rem]" /></span>
                  <div className="min-w-0 flex-1">
                    <h3 className="wrap-break-word text-sm font-semibold leading-5 sm:text-base">{agent.name}</h3>
                    <p className="mt-0.5 truncate text-xs text-muted" title={[agent.provider, agent.model].filter(Boolean).join(' · ')}>{[agent.provider, agent.model].filter(Boolean).join(' · ')}</p>
                    {agent.description && <p className="mt-2 line-clamp-2 text-sm leading-5 text-muted">{agent.description}</p>}
                  </div>
                  <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-[0.6875rem] font-semibold ${statusTone}`}>
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" /> {agent.status}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-[#fafbfe] px-4 py-2.5 sm:px-5">
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted"><Database aria-hidden="true" className="size-3.5 shrink-0" /> <span className="tabular-nums">{agent.tokens.toLocaleString()} tokens</span></span>
                  <button type="button" onClick={() => setActiveLaunchAgent(agent)} aria-label={`Run prompt with ${agent.name}`}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-accent transition hover:bg-lavender focus-visible:outline-2 focus-visible:outline-accent">
                    Run prompt <ArrowRight aria-hidden="true" className="size-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </section>

        <section aria-labelledby="dashboard-activity-title" className="min-w-0 space-y-3.5">
          <div className="flex min-h-9 items-center">
            <h2 id="dashboard-activity-title" className="text-lg font-semibold tracking-[-0.025em]">Recent activity</h2>
          </div>
          {visibleActivities.length === 0 ? (
            <div className="workspace-card flex min-h-40 flex-col items-center justify-center gap-2 px-5 py-7 text-center">
              <span className="grid size-10 place-items-center rounded-xl bg-[#eaf0ff] text-[#3557b8]"><Activity aria-hidden="true" className="size-5" /></span>
              <p className="mt-1 text-sm font-semibold">{activities.length ? 'No matching activity' : 'No recent activity'}</p>
              <p className="max-w-xs text-sm text-muted">{activities.length ? 'Try another search.' : 'New connections and prompt runs will appear here.'}</p>
            </div>
          ) : (
            <ul className="workspace-card divide-y divide-line overflow-hidden">
              {visibleActivities.map(activity => {
                const isRun = /blue|2f5d8a/i.test(activity.tagColorClass) || activity.title.endsWith('Live Run');
                const open = selectedActivity === activity.id;
                const Icon = isRun ? Activity : Plug;
                const panelId = `activity-response-${activity.id}`;
                return (
                  <li key={activity.id}>
                    <button type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setSelectedActivity(open ? null : activity.id)}
                      className="flex w-full items-start gap-2.5 px-4 py-3.5 text-left transition hover:bg-[#fafbfe] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:gap-3 sm:px-5">
                      <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${isRun ? 'bg-[#eaf0ff] text-[#3557b8]' : 'bg-positive-soft text-positive'}`}><Icon aria-hidden="true" className="size-4" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs text-muted">
                          <span>{isRun ? 'Prompt run' : 'Connection'}</span>
                          <time dateTime={activity.createdAt}>{formatWhen(activity.createdAt, activity.date)}</time>
                        </span>
                        <span className="mt-1 block wrap-break-word text-sm font-semibold leading-5">{activity.title}</span>
                        <span className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted">{activity.snippet}</span>
                        <span className="mt-2 flex items-center justify-between gap-2">
                          <span className="truncate rounded-md bg-[#f1f3f8] px-2 py-0.5 text-[0.6875rem] font-medium text-muted">{activity.modelTag}</span>
                          <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
                        </span>
                      </span>
                    </button>
                    {open && (
                      <div id={panelId} className="border-t border-line bg-[#fafbfe] px-4 py-4 sm:px-5">
                        <div className="max-h-[28rem] overflow-y-auto pr-1"><Markdown size="sm">{activity.response}</Markdown></div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
