import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { installAuth } from './auth.ts';
import { AuthStore } from './authStore.ts';
import { NeuroDatabase } from './db.ts';
import { registerImprovementsRoutes } from './improvements.ts';
import type { ImprovementsBundle } from '../src/lib/improvementsEngine.ts';

test('telemetry requires verified conversation IDs and keeps retries, proposals and baseline history consistent', async t => {
  const db = new NeuroDatabase(':memory:');
  const auth = new AuthStore(db.db);
  const app = express();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    db.db.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  installAuth(app, auth, new URL(origin));
  registerImprovementsRoutes(app, db);
  const workspace = { origin, cookie: `neuronest_session=${auth.createSession()}` };
  const integration = { authorization: `Bearer ${db.getOrCreateIngestKey()}` };
  const request = async (path: string, body?: object, headers: HeadersInit = workspace) => {
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...headers },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const correction = { type: 'correction', repository: 'team/app', message: 'Check the active package.' };
  const ingest = (eventId: string, conversationId?: string, repository = correction.repository) =>
    request('/api/telemetry/events', { ...correction, eventId, conversationId, repository }, integration);
  const get = async (): Promise<ImprovementsBundle> => (await request('/api/improvements')).data.improvements;

  assert.equal((await request('/api/improvements', undefined, {})).status, 401);
  assert.equal((await request('/api/improvements/ingest-key', undefined, integration)).status, 401);
  assert.equal((await request('/api/telemetry/events', correction)).status, 401);
  assert.equal((await request('/api/telemetry/events', { type: 'unknown' }, integration)).status, 400);
  assert.equal((await request('/api/telemetry/events', { tokensUsed: -1 }, integration)).status, 400);

  assert.equal((await ingest('legacy')).status, 201);
  await ingest('1', 'thread-a');
  await ingest('2', 'thread-a');
  assert.equal((await ingest('2', 'thread-a')).data.duplicate, true);
  await ingest('other-repository', 'thread-b', 'team_app');
  const forming = await get();
  assert.equal(forming.signalClusters.find(cluster => cluster.repository === 'team/app')?.conversationCount, 1);
  assert.equal(forming.improvementProposals.length, 0);
  assert.equal(forming.totalAnalyzedMessages, 4);

  assert.equal((await ingest('3', 'thread-b')).data.promotedProposal, true);
  const pending = await get();
  assert.equal(pending.improvementProposals.length, 1);
  const proposal = pending.improvementProposals[0];
  assert.equal(proposal.occurrences, 4);
  assert.equal(proposal.conversations, 2);
  assert.ok(Number.isFinite(Date.parse(proposal.detectedAt)));
  const decision = `/api/improvements/${proposal.id}/decision`;
  assert.equal((await request(decision, { decision: 'invalid' })).status, 400);
  assert.equal((await request(decision, { decision: 'applied' }, { cookie: workspace.cookie })).status, 403);
  assert.equal((await request(decision, { decision: 'applied' })).status, 200);
  assert.equal((await request(decision, { decision: 'applied' })).status, 200);
  assert.equal((await request(decision, { decision: 'dismissed' })).status, 409);
  assert.equal((await ingest('4', 'thread-b')).data.promotedProposal, false);
  assert.equal((await get()).improvementProposals.length, 1);

  assert.equal((await request('/api/improvements/feedback', { message: '  ' })).status, 400);
  const feedback = { eventId: 'feedback-1', message: 'The evidence is useful.' };
  await request('/api/improvements/feedback', feedback);
  await request('/api/improvements/feedback', feedback);
  const reset = await request('/api/improvements/reset', { baselineId: pending.baselineId });
  assert.equal(reset.status, 200);
  assert.equal(reset.data.improvements.totalAnalyzedMessages, 0);
  assert.deepEqual(reset.data.improvements.dailySignalSeries, []);
  assert.deepEqual(reset.data.improvements.frictionSignals, []);
  assert.equal(reset.data.improvements.improvementProposals[0].status, 'applied');
  assert.equal(reset.data.improvements.feedbackLog.length, 1);
  assert.equal((await ingest('4', 'thread-b')).data.duplicate, true);
  await ingest('5', 'thread-b');
  assert.equal((await request('/api/improvements/reset', { baselineId: pending.baselineId })).status, 409);
  assert.equal((await get()).totalAnalyzedMessages, 1);
  await ingest('6', 'thread-a');
  assert.equal((await ingest('7', 'thread-a')).data.promotedProposal, true);
  const nextBaseline = await get();
  assert.equal(nextBaseline.improvementProposals[0].status, 'pending');
  const secondReset = await request('/api/improvements/reset', { baselineId: nextBaseline.baselineId });
  assert.equal(secondReset.status, 200);
  assert.deepEqual((await get()).improvementProposals.map(entry => entry.status), ['dismissed', 'applied']);
});

test('signal detail pages preserve baseline totals and filter proposal evidence', () => {
  const db = new NeuroDatabase(':memory:');
  try {
    const timestamp = '2026-01-01T12:00:00.000Z';
    db.transaction(() => {
      for (let index = 0; index < 53; index++) {
        db.countTelemetryEvent(timestamp, 'steering');
        db.recordFrictionSignal({
          kind: 'steering', repository: index < 52 ? 'team/app' : 'team/docs', agentId: 'agent-one',
          agentName: 'Agent', message: 'Keep the existing configuration.', timestamp,
          conversationId: String(index % 2), targetFile: 'AGENTS.md',
        });
      }
      db.countTelemetryEvent(timestamp, 'message');
    });
    const bundle = db.getImprovementsBundle();
    assert.equal(bundle.frictionSignals.length, 50);
    assert.equal(bundle.signalRates.steeringCount, 53);
    assert.equal(bundle.signalRates.steeringPct, 98.1);
    const first = db.listFrictionSignals({ repository: 'team/app', type: 'steering' });
    const second = db.listFrictionSignals({ before: first.nextSignalCursor ?? undefined, repository: 'team/app', type: 'steering' });
    const evidence = [...first.frictionSignals, ...second.frictionSignals];
    assert.equal(new Set(evidence.map(signal => signal.id)).size, 52);
    assert.ok(evidence.every(signal => signal.repository === 'team/app'));
    assert.equal(second.nextSignalCursor, null);
  } finally {
    db.db.close();
  }
});
