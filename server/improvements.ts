import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import express, { type ErrorRequestHandler, type Express } from 'express';
import {
  IMPROVEMENT_FEEDBACK_LIMIT,
  REPOSITORY_LIMIT,
  SIGNAL_KINDS,
  SIGNAL_NOTE_LIMIT,
  type SignalKind,
} from '../src/lib/improvementsEngine.ts';
import type { JobLog } from '../src/context/NeuroContext.tsx';
import type { NeuroDatabase, StoredModelRow } from './db.ts';
import { WorkspaceActionError, workspaceRoute } from './workspaceActions.ts';

const isSignalKind = (type: unknown): type is SignalKind => SIGNAL_KINDS.some(kind => kind === type);
const digest = (value: string) => createHash('sha256').update(value).digest();

function textField(value: unknown, label: string, limit: number, required = false): string {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.trim().length > limit || (required && !value.trim())) {
    throw new WorkspaceActionError(400, `${label} must be ${required ? 'between 1 and' : 'at most'} ${limit} characters.`);
  }
  return value.trim();
}

function numericField(value: unknown, label: string, max: number, whole = false) {
  if (value == null) return 0;
  const number = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > max || (whole && !Number.isSafeInteger(number))) {
    throw new WorkspaceActionError(400, `${label} must be a non-negative ${whole ? 'integer' : 'number'} up to ${max}.`);
  }
  return number;
}

function claimEvent(db: NeuroDatabase, source: string, eventId: string) {
  if (!eventId) return true;
  const id = digest(JSON.stringify([source, eventId])).toString('hex');
  return Boolean(db.db.prepare('INSERT OR IGNORE INTO improvement_event_receipts (id) VALUES (?)').run(id).changes);
}

function targetFile(model: StoredModelRow | null | undefined) {
  return model?.provider === 'Claude Code' ? 'CLAUDE.md' : 'AGENTS.md';
}

export function registerImprovementsRoutes(app: Express, db: NeuroDatabase) {
  const json = express.json({ limit: '32kb' });
  const bundle = () => ({ improvements: db.getImprovementsBundle() });

  app.post('/api/telemetry/events', (req, res, next) => {
    const provided = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || req.get('x-ingest-key')?.trim();
    if (!provided || !timingSafeEqual(digest(provided), digest(db.getOrCreateIngestKey()))) {
      res.status(401).json({ error: 'Invalid or missing telemetry bearer key.' });
      return;
    }
    next();
  }, json, workspaceRoute(req => {
    if (!req.is('application/json') || !req.body || Array.isArray(req.body)) {
      throw new WorkspaceActionError(400, 'Send a JSON telemetry event.');
    }
    const body = req.body;
    const type = body.type ?? 'heartbeat';
    if (!isSignalKind(type) && type !== 'message' && type !== 'heartbeat') {
      throw new WorkspaceActionError(400, 'Unknown telemetry event type.');
    }
    const modelId = textField(body.modelId, 'Model ID', 200);
    const name = textField(body.agentName, 'Agent name', 200);
    const repository = textField(body.repository, 'Repository', REPOSITORY_LIMIT) || 'workspace/default';
    const conversationId = textField(body.conversationId, 'Conversation ID', 200);
    const message = textField(body.message, 'Signal note', SIGNAL_NOTE_LIMIT);
    const eventId = textField(body.eventId, 'Event ID', 200);
    const tokensUsed = numericField(body.tokensUsed, 'Tokens used', 1_000_000_000, true);
    const latencyMs = numericField(body.latencyMs, 'Latency', 86_400_000);

    return db.transaction(() => {
      if (!claimEvent(db, `external/${modelId || name}`, eventId)) {
        return { ok: true, recordedType: type, promotedProposal: false, duplicate: true };
      }
      const model = modelId ? db.getModelRow(modelId) : null;
      const agentName = name || model?.name || 'External agent';
      const timestamp = new Date().toISOString();
      db.countTelemetryEvent(timestamp, type);
      if (model) {
        db.db.prepare(`
          UPDATE connected_models SET tokens = tokens + ?, latency_ms = ?, status = 'Active', last_ping_at = ? WHERE id = ?
        `).run(tokensUsed, latencyMs || model.latency_ms, timestamp, model.id);
      }
      const promotedProposal = isSignalKind(type) && db.recordFrictionSignal({
        kind: type, agentId: model?.id || modelId || 'external_agent', agentName, repository, conversationId,
        message: message || `Captured ${type} signal from ${agentName}.`, timestamp, targetFile: targetFile(model),
      });
      return { ok: true, recordedType: type, promotedProposal };
    });
  }, 201));

  app.get('/api/improvements', workspaceRoute(bundle));
  app.post('/api/improvements/scan', workspaceRoute(bundle));
  app.get('/api/improvements/ingest-key', workspaceRoute(() => ({ ingestKey: db.getOrCreateIngestKey() })));
  app.get('/api/improvements/signals', workspaceRoute(req => {
    const before = textField(req.query.before, 'Signal cursor', 200);
    const repository = textField(req.query.repository, 'Repository', REPOSITORY_LIMIT);
    const type = req.query.type;
    if ((type !== undefined || repository) && (!isSignalKind(type) || !repository)) {
      throw new WorkspaceActionError(400, 'Choose a repository and signal type together.');
    }
    if (before && !db.db.prepare('SELECT 1 FROM friction_signals WHERE id = ?').get(before)) {
      throw new WorkspaceActionError(409, 'The signal list changed. Refresh telemetry and open details again.');
    }
    return db.listFrictionSignals({ before, repository, type: isSignalKind(type) ? type : undefined });
  }));

  app.post('/api/improvements/signals', json, workspaceRoute(req => {
    const { type, repository, message, conversationId, eventId } = req.body ?? {};
    if (!isSignalKind(type)) throw new WorkspaceActionError(400, 'Choose a signal type.');
    const jobId = textField(conversationId, 'Job conversation', 200, true);
    const repo = textField(repository, 'Repository', REPOSITORY_LIMIT, true);
    const note = textField(message, 'Signal note', SIGNAL_NOTE_LIMIT, true);
    const receipt = textField(eventId, 'Event ID', 200, true);

    db.transaction(() => {
      if (!claimEvent(db, 'workspace/job-signal', receipt)) return;
      const job = db.db.prepare('SELECT assigned_to_id, assigned_to_name, logs_json, output_summary FROM jobs WHERE id = ?').get(jobId);
      if (!job) throw new WorkspaceActionError(404, 'Job conversation not found.');
      const reply = (JSON.parse(String(job.logs_json)) as JobLog[]).filter(log => log.role === 'agent').at(-1);
      if (!reply && !job.output_summary) throw new WorkspaceActionError(409, 'Choose a job with an agent reply.');
      const agentId = reply?.agentId || String(job.assigned_to_id || 'workspace_agent');
      const model = db.getModelRow(agentId);
      const agentName = reply?.author || model?.name || String(job.assigned_to_name || 'Workspace agent');
      const timestamp = new Date().toISOString();
      db.countTelemetryEvent(timestamp, type);
      db.recordFrictionSignal({ kind: type, agentId, agentName, repository: repo, conversationId: jobId,
        message: note, timestamp, targetFile: targetFile(model) });
    });
    return bundle();
  }, 201));

  app.post('/api/improvements/:id/decision', json, workspaceRoute(req => {
    const decision = req.body?.decision;
    if (decision !== 'applied' && decision !== 'dismissed') {
      throw new WorkspaceActionError(400, 'Choose applied or dismissed.');
    }
    db.transaction(() => {
      const proposal = db.db.prepare('SELECT status FROM improvement_proposals WHERE id = ?').get(req.params.id);
      if (!proposal) throw new WorkspaceActionError(404, 'Proposal not found.');
      if (proposal.status === decision) return;
      if (proposal.status !== 'pending') throw new WorkspaceActionError(409, 'This proposal has already been resolved. Refresh telemetry to see its status.');
      db.db.prepare('UPDATE improvement_proposals SET status = ? WHERE id = ?').run(decision, req.params.id);
    });
    return bundle();
  }));

  app.post('/api/improvements/reset', json, workspaceRoute(req => {
    const baselineId = textField(req.body?.baselineId, 'Baseline ID', 200);
    db.transaction(() => {
      if (baselineId && baselineId !== db.getImprovementsBaseline()) {
        throw new WorkspaceActionError(409, 'The baseline has already changed. Refresh telemetry to see it.');
      }
      db.db.exec(`
        DELETE FROM friction_signals;
        DELETE FROM signal_clusters;
        DELETE FROM daily_signal_series;
        UPDATE improvement_proposals SET status = 'dismissed' WHERE status = 'pending';
      `);
      db.setSetting('analyzed_messages_count', '0');
      db.setSetting('improvements_baseline', randomUUID());
    });
    return bundle();
  }));

  app.post('/api/improvements/feedback', json, workspaceRoute(req => {
    const message = textField(req.body?.message, 'Feedback', IMPROVEMENT_FEEDBACK_LIMIT, true);
    const eventId = textField(req.body?.eventId, 'Event ID', 200);
    const id = eventId ? digest(eventId).toString('hex') : randomUUID();
    db.db.prepare('INSERT OR IGNORE INTO feedback_entries (id, text, submitted_at) VALUES (?, ?, ?)')
      .run(`fb_${id}`, message, new Date().toISOString());
    return bundle();
  }, 201));

  const jsonErrors: ErrorRequestHandler = (error, _req, res, next) => {
    if (error.type === 'entity.too.large') res.status(413).json({ error: 'The telemetry request is too large.' });
    else if (error.type === 'entity.parse.failed') res.status(400).json({ error: 'The request contains invalid JSON.' });
    else next(error);
  };
  app.use(['/api/improvements', '/api/telemetry/events'], jsonErrors);
}
