import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { installAuth } from './server/auth.ts';
import { ADMIN_USERNAME, AuthStore } from './server/authStore.ts';
import { registerCodexChat } from './server/codexChat.ts';
import { NeuroDatabase } from './server/db.ts';
import { workspaceActions, workspaceRoute } from './server/workspaceActions.ts';
import { registerAttachmentRoutes } from './server/attachments.ts';
import { DeviceHub } from './server/devices.ts';
import { localAgentEndpoint } from './src/lib/modelConnection.ts';
import { DOWNLOAD_FILES, latestDesktopRelease, type DownloadOs } from './server/releases.ts';
import { configureLocalAgents } from './server/localAgents.ts';
import { findBestIdleAgent } from './src/lib/jobAssignment.ts';
import { registerImprovementsRoutes } from './server/improvements.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY);

  const db = new NeuroDatabase();
  const workspaceSecret = db.getWorkspaceSecret();
  const workspace = workspaceActions(db, workspaceSecret);
  const deviceHub = new DeviceHub(db);
  configureLocalAgents(deviceHub);
  // When Codex or Claude Code is ready on a computer, add an agent for it (once), so it shows up in New chat.
  deviceHub.onHarnessReady = (device, harness) => {
    const provider = harness === 'claude' ? 'Claude Code' : 'Codex CLI';
    const label = harness === 'claude' ? 'Claude Code' : 'Codex';
    const endpointUrl = localAgentEndpoint(provider, device.id);
    if (db.listModels().some(model => model.endpointUrl === endpointUrl)) return;
    workspace.createModel({
      name: `${label} on ${device.name}`, provider, modelId: 'default', endpointUrl,
      runtime: 'Local Workstation', category: 'Engineering',
      description: `${label} running on ${device.name} with your ${harness === 'claude' ? 'Claude' : 'ChatGPT'} account.`,
    });
  };
  const startedAt = Date.now();

  // ── Health check (returns agent count & SQLite connection status) ──
  app.get('/api/health', (_req, res) => {
    const health = db.checkHealth();
    const payload = {
      ...health,
      modelsCount: health.agentCount,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      checkedAt: new Date().toISOString(),
    };
    res.status(health.ok ? 200 : 503).json(payload);
  });

  const publicUrl = new URL(process.env.APP_URL || `http://localhost:${PORT}`);
  installAuth(app, new AuthStore(db.db), publicUrl);
  registerImprovementsRoutes(app, db);
  app.use(express.json({ limit: '2mb' }));
  registerAttachmentRoutes(app, db);
  registerCodexChat(app, db, workspace, workspaceSecret);

  // ── Bootstrap all persisted workspace state ──
  app.get('/api/bootstrap', (_req, res) => {
    const models = db.listModels();
    const jobs = db.listJobs();
    const activities = db.listActivities();
    const improvements = db.getImprovementsBundle();

    res.json({
      models,
      jobs,
      activities,
      workflows: [],
      teamMembers: [{ id: ADMIN_USERNAME, name: ADMIN_USERNAME, role: 'Workspace administrator' }],
      improvements,
      deployInfo: {
        telemetryPath: '/api/telemetry/events',
        storageMode: 'sqlite',
      },
    });
  });

  // ── Desktop app downloads: always the latest GitHub release ──
  app.get('/download/:os', async (req, res) => {
    const os = String(req.params.os).toLowerCase() as DownloadOs;
    const release = os in DOWNLOAD_FILES ? await latestDesktopRelease() : null;
    const url = release?.urls[os];
    if (url) res.redirect(302, url);
    else res.redirect(302, '/download#download');
  });

  // ── Computers that run Codex / Claude Code (AgentHub connector) ──
  deviceHub.registerRoutes(app);
  app.get('/connector/agenthub-connector.mjs', (_req, res) => {
    res.set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.sendFile(path.resolve('connector/agenthub-connector.mjs'));
  });

  // ── Probe an arbitrary endpoint before saving ──
  app.post('/api/probe', workspaceRoute(req => workspace.probeConnection(req.body ?? {})));

  // ── Connect a new already-created model ──
  app.post('/api/models', workspaceRoute(req => workspace.createModel(req.body ?? {}), 201));

  // ── Update model connection, status, or vote ──
  app.patch('/api/models/:id', workspaceRoute(req => workspace.updateModel(req.params.id, req.body ?? {})));

  // ── Disconnect model ──
  app.delete('/api/models/:id', workspaceRoute(req => workspace.disconnectModel(req.params.id)));

  // ── Real server-side ping to connected model endpoint ──
  app.post('/api/models/:id/ping', workspaceRoute(req => workspace.pingModel(req.params.id)));

  // ── Real server-side prompt proxy to connected model ──
  app.post('/api/models/:id/run', workspaceRoute(req => workspace.runModel(req.params.id, String(req.body?.promptText || '').trim())));

  // ── Jobs CRUD & Auto-Assignment ──
  app.post('/api/jobs', workspaceRoute(req => workspace.createJob(req.body ?? {}), 201));

  app.patch('/api/jobs/:id', workspaceRoute(req => workspace.updateJob(req.params.id, req.body ?? {})));
  app.post('/api/jobs/:id/messages', workspaceRoute(req => workspace.runJobMessage(req.params.id, req.body?.message)));
  app.get('/api/jobs/:id/progress', workspaceRoute(req => workspace.getJobProgress(req.params.id)));

  app.post('/api/jobs/auto-assign', (_req, res) => {
    const models = db.listModels();
    const jobs = db.listJobs();
    const queued = jobs.filter(j => j.status === 'queued' || j.assignedType === 'unassigned');
    let mutableModels = [...models];
    let assignedCount = 0;
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    for (const job of queued) {
      const idleModel = findBestIdleAgent(job, mutableModels);
      if (!idleModel) continue;

      mutableModels = mutableModels.map(m =>
        m.id === idleModel.id ? { ...m, status: 'Active', isRunning: true } : m
      );
      const nextLogs = [
        ...job.logs,
        {
          timestamp: nowTime,
          message: `Auto-assigned to dormant connected model "${idleModel.name}" (${idleModel.model}). Status awakened to ACTIVE.`,
          level: 'success',
        },
      ];

      db.db
        .prepare('UPDATE jobs SET assigned_type = ?, assigned_to_id = ?, assigned_to_name = ?, status = ?, logs_json = ? WHERE id = ?')
        .run('agent', idleModel.id, idleModel.name, 'in_progress', JSON.stringify(nextLogs), job.id);

      db.db.prepare('UPDATE connected_models SET status = ? WHERE id = ?').run('Active', idleModel.id);
      assignedCount++;
    }

    res.json({ assignedCount, jobs: db.listJobs(), models: db.listModels() });
  });

  // ── Frontend Serving (Vite middleware in dev, static dist/ in prod) ──
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AgentHub server running on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'} · SQLite: ${db.dbPath})`);
  });
}

startServer().catch(err => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
