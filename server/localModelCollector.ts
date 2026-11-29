import type { AgentStep } from '../src/lib/agentSteps.ts';

/**
 * Reads a local model's streamed answer as relayed by the connector (one JSON event per line):
 *   {"type":"delta","text":"…"}      answer text
 *   {"type":"reasoning","text":"…"}  reasoning text (LM Studio / llama.cpp "reasoning_content")
 *   {"type":"done","usage":{"prompt_tokens":1,"completion_tokens":2}}
 *   {"type":"error","message":"…"}
 * Models that think inside <think>…</think> (DeepSeek-R1, Qwen3) get that part shown as a step.
 */
export function createLocalModelCollector() {
  let buffer = '', content = '', reasoning = '', tokens = 0, error = '';

  function split() {
    // Reasoning in <think> tags, including an unfinished block while it streams.
    const thinkParts: string[] = [];
    let answer = content.replace(/<think>([\s\S]*?)<\/think>/g, (_m, inner: string) => { thinkParts.push(inner); return ''; });
    const open = answer.indexOf('<think>');
    if (open >= 0) { thinkParts.push(answer.slice(open + 7)); answer = answer.slice(0, open); }
    const thinking = [reasoning, ...thinkParts].map(t => t.trim()).filter(Boolean).join('\n\n');
    return { answer: answer.trim(), thinking };
  }

  function handle(line: string) {
    if (!line.startsWith('{')) return;
    let event: { type?: string; text?: unknown; message?: unknown; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    try { event = JSON.parse(line); } catch { return; }
    if (event.type === 'delta' && typeof event.text === 'string') content += event.text;
    if (event.type === 'reasoning' && typeof event.text === 'string') reasoning += event.text;
    if (event.type === 'done') tokens = (event.usage?.prompt_tokens || 0) + (event.usage?.completion_tokens || 0);
    if (event.type === 'error' && typeof event.message === 'string') error = event.message;
  }

  const steps = (): AgentStep[] => {
    const { thinking } = split();
    return thinking ? [{ kind: 'thinking', text: thinking.slice(0, 6000) }] : [];
  };

  return {
    push(chunk: string) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) handle(line.trim());
      return lines.length > 0;
    },
    steps,
    finish() {
      if (buffer.trim()) handle(buffer.trim());
      buffer = '';
      const { answer } = split();
      return { text: answer, tokens, error, steps: steps() };
    },
  };
}
