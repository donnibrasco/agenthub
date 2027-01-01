import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, CircleAlert, CircleCheck, Database, LoaderCircle, Send, X } from 'lucide-react';
import { useNeuro, type NeuroAgent } from '../context/NeuroContext';
import { submitOnEnter } from '../lib/submitOnEnter';
import { AssistantMessage } from './ChatMessage';

export function LaunchAgentModal() {
  const { activeLaunchAgent, setActiveLaunchAgent, launchAgentPrompt } = useNeuro();
  if (!activeLaunchAgent) return null;

  return <LaunchPrompt key={activeLaunchAgent.id} agent={activeLaunchAgent} onClose={() => setActiveLaunchAgent(null)} onRun={launchAgentPrompt} />;
}

function LaunchPrompt({ agent, onClose, onRun }: { agent: NeuroAgent; onClose: () => void; onRun: (id: string, prompt: string) => Promise<string> }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    promptRef.current?.focus();
    return () => dialog?.close();
  }, []);

  function close() {
    if (running) return;
    dialogRef.current?.close();
    onClose();
  }

  async function handleRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!prompt.trim() || running) return;
    setRunning(true);
    setResult(null);
    setError(null);
    try {
      setResult(await onRun(agent.id, prompt));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The model request failed.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="launch-prompt-title" onCancel={event => { event.preventDefault(); close(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-3xl border border-line bg-white text-ink shadow-[0_24px_80px_#15162a35] backdrop:bg-[#15162a]/50 backdrop:backdrop-blur-sm">
      <div className="flex items-start gap-3 border-b border-line px-4 py-4 sm:items-center sm:px-6 sm:py-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-lavender text-accent"><Bot aria-hidden="true" className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h2 id="launch-prompt-title" className="text-lg font-semibold tracking-[-0.025em]">Run a prompt</h2>
          <p className="wrap-break-word text-sm text-muted">{[agent.name, agent.model].filter(Boolean).join(' · ')}</p>
        </div>
        <button type="button" onClick={close} disabled={running} aria-label="Close prompt"
          className="grid size-9 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-lavender hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40">
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>

      <div className="space-y-4 p-4 sm:p-6">
        <form onSubmit={handleRun} className="space-y-3.5">
          <div>
            <label htmlFor="launch-prompt-input" className="mb-1.5 block text-sm font-medium">Prompt</label>
            <textarea ref={promptRef} id="launch-prompt-input" rows={4} value={prompt} onChange={event => setPrompt(event.target.value)} onKeyDown={submitOnEnter}
              readOnly={running} placeholder="What would you like the agent to do?"
              className="workspace-input w-full resize-y rounded-xl p-3 text-sm leading-6 placeholder:text-[#77809b]" />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted"><Database aria-hidden="true" className="size-3.5" /> <span className="tabular-nums">{agent.tokens.toLocaleString()} tokens processed</span></span>
            <button type="submit" disabled={running || !prompt.trim()} className="workspace-primary">
              {running ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Send aria-hidden="true" className="size-4" />}
              {running ? 'Running…' : 'Run prompt'}
            </button>
          </div>
          <span role="status" className="sr-only">{running ? 'Running prompt…' : ''}</span>
        </form>

        {error && <p role="alert" className="flex items-start gap-2 rounded-xl border border-[#f4d6d3] bg-[#fff3f2] p-3 text-sm text-[#9d332e]"><CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> <span className="min-w-0 wrap-break-word">{error}</span></p>}
        {result !== null && (
          <div className="space-y-3 rounded-2xl border border-line bg-[#fafbfe] p-4">
            <p role="status" className="flex items-center gap-1.5 text-xs font-semibold text-positive"><CircleCheck aria-hidden="true" className="size-4" /> Saved to recent activity</p>
            <AssistantMessage name={agent.name} text={result} />
          </div>
        )}
      </div>
    </dialog>
  );
}
