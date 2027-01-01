import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { MessageCircle } from 'lucide-react';
import { NeuroProvider, useNeuro, type ActiveTab } from './context/NeuroContext';
import { NeuroSidebar } from './components/NeuroSidebar';
import { NeuroHeader } from './components/NeuroHeader';
import { DashboardView } from './components/DashboardView';
import { ConnectionsView } from './components/ConnectionsView';
import { WorkflowsListView } from './components/WorkflowsListView';
import { JobsManagementView } from './components/JobsManagementView';
import { ImprovementsView } from './components/ImprovementsView';
import { AnalyticsView } from './components/AnalyticsView';
import { LaunchAgentModal } from './components/LaunchAgentModal';
import { ConnectModelModal } from './components/ConnectModelModal';
import { CodexChat } from './components/CodexChat';
import { TimelineView } from './components/TimelineView';
import { NewJobView } from './components/NewJobView';
import { JobThreadView } from './components/JobThreadView';

function NeuroApp() {
  const { activeTab, setActiveTab, jobs } = useNeuro();
  const [chatOpen, setChatOpen] = useState(false);
  const [thread, setThread] = useState<{ id: string; run: boolean } | null>(null);
  const chatOrigin = useRef<{ button: HTMLButtonElement; scrollY: number; tab: typeof activeTab } | null>(null);
  const timelineScroll = useRef(0);
  const showWorkspaceActions = activeTab !== 'timeline' && activeTab !== 'new-chat';
  const showSearch = activeTab === 'agents' || activeTab === 'dashboards' || activeTab === 'jobs' || activeTab === 'workflows';
  const showChatButton = showWorkspaceActions && activeTab !== 'agents';
  const selectedJob = thread && jobs.find(job => job.id === thread.id);

  function navigate(tab: ActiveTab) {
    setThread(null);
    setActiveTab(tab);
    window.scrollTo(0, 0);
  }

  function openJob(id: string, run = false) {
    timelineScroll.current = activeTab === 'timeline' ? window.scrollY : 0;
    setThread({ id, run });
    setActiveTab('timeline');
    window.scrollTo(0, 0);
  }

  function closeThread() {
    setThread(null);
    window.requestAnimationFrame(() => window.scrollTo(0, timelineScroll.current));
  }

  function openChat(event: MouseEvent<HTMLButtonElement>) {
    chatOrigin.current = { button: event.currentTarget, scrollY: window.scrollY, tab: activeTab };
    setChatOpen(true);
  }

  useEffect(() => {
    if (chatOpen || !chatOrigin.current) return;
    const origin = chatOrigin.current;
    chatOrigin.current = null;
    if (origin.tab === activeTab) {
      window.scrollTo(0, origin.scrollY);
      origin.button.focus({ preventScroll: true });
    }
  }, [activeTab, chatOpen]);

  return (
    <div className="workspace-page min-h-screen font-sans antialiased">
      <div className={chatOpen ? 'hidden' : 'flex min-h-screen'}>
        <a href="#workspace-main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:shadow-md">Skip to content</a>
        <NeuroSidebar onNavigate={navigate} />
        <div className="flex min-w-0 flex-1 flex-col">
          <NeuroHeader showSearch={showSearch} showConnect={showChatButton && activeTab !== 'dashboards'} />
          <main id="workspace-main" tabIndex={-1} className={`mx-auto w-full min-w-0 max-w-[88rem] flex-1 px-3.5 py-5 sm:px-7 sm:py-8 lg:px-9 lg:py-10 ${showChatButton ? 'pb-24 sm:pb-24 lg:pb-24' : ''}`}>
            {activeTab === 'timeline' && (
              <>
                <div hidden={Boolean(selectedJob)}><TimelineView onNewChat={() => navigate('new-chat')} onOpenJob={openJob} /></div>
                {selectedJob && thread && <JobThreadView key={selectedJob.id} job={selectedJob} startOnOpen={thread.run} onBack={closeThread} />}
              </>
            )}
            {activeTab === 'new-chat' && <NewJobView onStarted={openJob} onAskCodex={openChat} onManageConnections={() => navigate('agents')} />}
            {activeTab === 'dashboards' && <DashboardView onManageConnections={() => navigate('agents')} />}
            {activeTab === 'agents' && <ConnectionsView onNewChat={() => navigate('new-chat')} />}
            {activeTab === 'jobs' && <JobsManagementView />}
            {activeTab === 'improvements' && <ImprovementsView />}
            {activeTab === 'workflows' && <WorkflowsListView />}
            {activeTab === 'analytics' && <AnalyticsView />}
          </main>
          <footer className="mx-auto w-full max-w-[88rem] px-3.5 pb-4 text-xs text-subtle sm:px-7 lg:px-9">
            AgenticProcess
          </footer>
        </div>
        {showChatButton && (
          <button type="button" onClick={openChat}
            className="workspace-primary fixed right-4 bottom-4 z-40 rounded-full shadow-lg shadow-accent/20 sm:bottom-6 sm:right-6">
            <MessageCircle aria-hidden="true" className="size-4.5" /><span className="sr-only sm:not-sr-only">Ask Codex</span>
          </button>
        )}
      </div>

      <CodexChat open={chatOpen} onClose={() => setChatOpen(false)} />
      <LaunchAgentModal />
      <ConnectModelModal />
    </div>
  );
}

export default function App() {
  return (
    <NeuroProvider>
      <NeuroApp />
    </NeuroProvider>
  );
}
