import { Activity, Download, GitBranch, Layers3, LayoutGrid, ListTodo, LogOut, Plus, Plug, Sparkles, UserRound, Workflow } from 'lucide-react';
import { useNeuro, type ActiveTab } from '../context/NeuroContext';
import { desktopBridge } from '../lib/devices';

const mainLinks = [
  { tab: 'timeline', Icon: Layers3 },
  { tab: 'agents', Icon: Plug },
  { tab: 'jobs', Icon: ListTodo },
  { tab: 'workflows', Icon: GitBranch },
] as const;

const insightsLinks = [
  { tab: 'dashboards', Icon: LayoutGrid },
  { tab: 'analytics', Icon: Activity },
  { tab: 'improvements', Icon: Sparkles },
] as const;

export const tabLabels: Record<ActiveTab, string> = {
  'new-chat': 'New chat',
  timeline: 'Timeline',
  agents: 'Connections',
  jobs: 'Jobs & tasks',
  workflows: 'Workflows',
  dashboards: 'Dashboard',
  analytics: 'Usage',
  improvements: 'Improvements',
};

export function NeuroSidebar({ onNavigate }: { onNavigate: (tab: ActiveTab) => void }) {
  const { activeTab } = useNeuro();

  function renderLink({ tab, Icon }: (typeof mainLinks | typeof insightsLinks)[number]) {
    const active = activeTab === tab;
    const label = tabLabels[tab];
    const colors = active
      ? 'bg-[#343053] text-white ring-1 ring-inset ring-[#49416d]'
      : 'text-[#b8bad0] hover:bg-[#24253e] hover:text-white';
    return (
      <button key={tab} type="button" onClick={() => onNavigate(tab)} aria-current={active ? 'page' : undefined} title={label}
        className={`group relative flex min-h-10 w-full items-center justify-center gap-3 rounded-lg px-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-[#afa0ff] md:justify-start md:px-3 ${colors}`}>
        <Icon aria-hidden="true" className={`size-[17px] shrink-0 ${active ? 'text-[#c0b3ff]' : 'text-[#a5a8c3] group-hover:text-[#d0c8ff]'}`} />
        <span className="sr-only md:not-sr-only">{label}</span>
        {active && <span aria-hidden="true" className="absolute -left-2 h-4 w-0.5 rounded-r-full bg-[#a591ff] md:-left-4" />}
      </button>
    );
  }

  return (
    <aside className="sticky top-0 z-30 flex h-dvh w-[54px] shrink-0 flex-col overflow-y-auto border-r border-[#252642] bg-rail p-2 text-white md:w-[212px] md:p-4 xl:w-[232px]">
      <button type="button" onClick={() => onNavigate('timeline')} title="AgentHub"
        className="flex min-h-11 items-center justify-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-[#afa0ff] md:justify-start md:px-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-[#7358ef] text-white shadow-[0_3px_12px_#7d63f54d]">
          <Workflow aria-hidden="true" className="size-[18px]" strokeWidth={2.2} />
        </span>
        <span className="sr-only text-lg font-semibold tracking-[-0.035em] md:not-sr-only">AgentHub</span>
      </button>

      <nav aria-label="Workspace" className="mt-5 space-y-5 md:mt-7 md:space-y-6">
        <button type="button" onClick={() => onNavigate('new-chat')} title="New chat" aria-current={activeTab === 'new-chat' ? 'page' : undefined}
          className="flex min-h-10 w-full items-center justify-center gap-2.5 rounded-lg bg-[#6349dd] px-2 text-sm font-semibold text-white transition hover:bg-[#7358ef] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#afa0ff] md:justify-start md:px-3">
          <Plus aria-hidden="true" className="size-[18px] shrink-0" />
          <span className="sr-only md:not-sr-only">New chat</span>
        </button>
        <div className="space-y-1">
          <p className="mb-2 hidden px-3 text-[11px] font-semibold tracking-[0.12em] text-[#9194b3] uppercase md:block">Workspace</p>
          {mainLinks.map(renderLink)}
        </div>
        <div className="space-y-1 border-t border-[#2b2c47] pt-3 md:border-0 md:pt-0">
          <p className="mb-2 hidden px-3 text-[11px] font-semibold tracking-[0.12em] text-[#9194b3] uppercase md:block">Insights</p>
          {insightsLinks.map(renderLink)}
        </div>
      </nav>

      <div className="mt-auto pt-6">
        {!desktopBridge() && (
          <a href="/download#download" title="Download desktop app"
            className="mb-3 flex min-h-9 w-full items-center justify-center gap-2.5 rounded-lg text-xs font-medium text-[#c2c3dc] transition hover:bg-[#24253e] hover:text-white focus-visible:outline-2 focus-visible:outline-[#afa0ff] md:justify-start md:px-3">
            <Download aria-hidden="true" className="size-4 shrink-0" /><span className="sr-only md:not-sr-only">Desktop app</span>
          </a>
        )}
        <div className="flex flex-col items-center gap-2 border-t border-[#2b2c47] pt-3 md:flex-row md:gap-2.5 md:px-1">
          <span className="hidden size-8 shrink-0 place-items-center rounded-lg bg-[#302b4d] text-[#c9bdff] md:grid">
            <UserRound aria-hidden="true" className="size-4" />
          </span>
          <span className="sr-only flex-1 text-xs font-medium text-[#dedff0] md:not-sr-only">Workspace admin</span>
          <form action="/logout" method="post">
            <button type="submit" title="Sign out" aria-label="Sign out" className="grid size-8 place-items-center rounded-lg text-[#b8bad0] transition hover:bg-[#24253e] hover:text-white focus-visible:outline-2 focus-visible:outline-[#afa0ff]">
              <LogOut aria-hidden="true" className="size-[17px]" />
            </button>
          </form>
        </div>
      </div>
    </aside>
  );
}
