import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Bot, ChevronDown, ChevronRight, Database, Plug, RefreshCw, Search, X } from 'lucide-react';
import { useNeuro } from '../context/NeuroContext';
import { tabLabels } from './NeuroSidebar';

interface SystemHealthResponse {
  ok: boolean;
  status: 'healthy' | 'degraded';
  database: 'connected' | 'disconnected';
  storage: string;
  agentCount: number;
  activeAgentCount: number;
  uptimeSeconds: number;
  checkedAt: string;
  error?: string;
}

export function NeuroHeader({ showSearch, showConnect }: { showSearch: boolean; showConnect: boolean }) {
  const { activeTab, searchQuery, setSearchQuery, setIsConnectModalOpen, setEditingModel, agents } = useNeuro();
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLButtonElement>(null);
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [isCheckingHealth, setIsCheckingHealth] = useState(true);
  const [isStatusOpen, setIsStatusOpen] = useState(false);

  const fetchHealth = useCallback(async () => {
    setIsCheckingHealth(true);
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const data = (await res.json()) as SystemHealthResponse;
      setHealth(data);
      setHealthError(res.ok && data.ok ? null : data.error || 'Health check degraded');
    } catch {
      setHealthError('Server unreachable');
    } finally {
      setIsCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    void fetchHealth();
    const timer = window.setInterval(() => { void fetchHealth(); }, 15000);
    return () => window.clearInterval(timer);
  }, [fetchHealth, agents.length]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && inputRef.current) {
        event.preventDefault();
        inputRef.current.focus();
      } else if (event.key === 'Escape' && isStatusOpen) {
        setIsStatusOpen(false);
        if (popoverRef.current?.contains(document.activeElement)) statusRef.current?.focus();
      }
    }
    function onPointerDown(event: PointerEvent) {
      if (!popoverRef.current?.contains(event.target as Node)) setIsStatusOpen(false);
    }

    window.addEventListener('keydown', onKeyDown);
    if (isStatusOpen) document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isStatusOpen]);

  const checking = !health && !healthError && isCheckingHealth;
  const healthy = Boolean(health?.ok && health.database === 'connected' && !healthError);
  const statusLabel = checking ? 'Checking' : healthy ? 'Operational' : 'Degraded';
  const dot = checking ? 'bg-[#c28618]' : healthy ? 'bg-[#258a64]' : 'bg-[#c74745]';
  const statusTone = checking
    ? 'bg-[#fff4dc] text-[#815910]'
    : healthy
      ? 'bg-positive-soft text-positive'
      : 'bg-[#fff0f0] text-[#a73737]';

  return (
    <header className="sticky top-0 z-30 flex min-h-16 items-center gap-2 border-b border-line bg-white/95 px-3 sm:gap-4 sm:px-7 lg:px-9">
      <div className={`min-w-0 flex-1 items-center gap-2 text-sm ${showSearch ? 'hidden lg:flex' : 'flex'}`}>
        <span className="hidden text-muted sm:inline">Workspace</span>
        <ChevronRight aria-hidden="true" className="hidden size-3.5 shrink-0 text-subtle sm:block" />
        <span className="truncate font-semibold text-ink">{tabLabels[activeTab]}</span>
      </div>
      {showSearch && (
        <div className="relative min-w-0 flex-1 lg:max-w-[20rem] xl:max-w-[24rem]">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
          <input ref={inputRef} type="search" value={searchQuery} onChange={event => setSearchQuery(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape' && searchQuery) setSearchQuery(''); }}
            placeholder="Search workspace" aria-label="Global workspace search"
            className="workspace-input h-9 w-full bg-workspace pr-8 pl-9 text-sm [&::-webkit-search-cancel-button]:hidden" />
          {searchQuery && (
            <button type="button" onClick={() => { setSearchQuery(''); inputRef.current?.focus(); }} aria-label="Clear search"
              className="absolute top-1/2 right-1 grid size-7 -translate-y-1/2 place-items-center rounded text-muted hover:bg-lavender focus-visible:outline-2 focus-visible:outline-accent">
              <X aria-hidden="true" className="size-3.5" />
            </button>
          )}
        </div>
      )}

      <div className="relative ml-auto shrink-0" ref={popoverRef}>
        <button ref={statusRef} type="button" onClick={() => setIsStatusOpen(open => !open)} aria-expanded={isStatusOpen}
          aria-label="System Status" title="System Status" data-testid="system-status-indicator"
          className="flex min-h-9 items-center gap-2 rounded-lg border border-line bg-white px-2.5 text-xs font-medium text-ink transition hover:bg-workspace focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:px-3">
          <span aria-hidden="true" className={`size-2 rounded-full ${dot}`} />
          <span className="hidden sm:inline">{statusLabel}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 text-subtle" />
        </button>

        {isStatusOpen && (
          <section aria-label="System Status Details" className="workspace-card absolute top-full right-0 mt-2 w-[min(14rem,calc(100vw-7rem))] space-y-3 p-4 text-xs shadow-xl sm:w-72">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">System status</h2>
              <span className={`rounded-full px-2 py-1 font-semibold ${statusTone}`}>{statusLabel}</span>
            </div>
            <dl className="space-y-2.5 border-y border-line py-3">
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-1.5 text-muted"><Database aria-hidden="true" className="size-3.5" /> Database</dt>
                <dd className="text-right font-medium capitalize">{healthError ? 'disconnected' : health?.database ?? 'checking'}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-1.5 text-muted"><Bot aria-hidden="true" className="size-3.5" /> Agents</dt>
                <dd className="text-right font-medium">{health?.agentCount ?? agents.length} connected · {health?.activeAgentCount ?? 0} active</dd>
              </div>
              {typeof health?.uptimeSeconds === 'number' && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-1.5 text-muted"><Activity aria-hidden="true" className="size-3.5" /> Server uptime</dt>
                  <dd className="font-medium tabular-nums">{health.uptimeSeconds.toLocaleString()}s</dd>
                </div>
              )}
            </dl>
            {healthError && <p className="rounded-lg bg-[#fff0f0] p-2 text-[#a73737]">{healthError}</p>}
            <div className="flex items-center justify-between gap-2">
              <span className="text-subtle">{health?.checkedAt ? `Checked ${new Date(health.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Checking…'}</span>
              <button type="button" onClick={() => void fetchHealth()} disabled={isCheckingHealth} className="workspace-button min-h-8 px-2 text-xs">
                <RefreshCw aria-hidden="true" className={`size-3 ${isCheckingHealth ? 'motion-safe:animate-spin' : ''}`} /> Refresh
              </button>
            </div>
          </section>
        )}
      </div>

      {showConnect && (
        <button type="button" onClick={() => { setEditingModel(null); setIsConnectModalOpen(true); }}
          className="workspace-button hidden min-h-9 shrink-0 text-xs sm:inline-flex">
          <Plug aria-hidden="true" className="size-4" /> Connect agent
        </button>
      )}
    </header>
  );
}
