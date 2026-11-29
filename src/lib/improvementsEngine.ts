export const SIGNAL_KINDS = ['correction', 'steering', 'frustration'] as const;
export type SignalKind = typeof SIGNAL_KINDS[number];
export const SIGNAL_NOTE_LIMIT = 2000;
export const IMPROVEMENT_FEEDBACK_LIMIT = 2000;
export const REPOSITORY_LIMIT = 200;

export interface FrictionSignal {
  id: string;
  kind: SignalKind;
  agentId: string;
  agentName: string;
  repository: string;
  message: string;
  timestamp: string;
  dayLabel: string;
  conversationId?: string;
}

export interface SignalCluster {
  id: string;
  title: string;
  repository?: string;
  kind: SignalKind;
  occurrences: number;
  conversationCount: number;
  targetFile: string;
  modelNames: string[];
  status: 'forming' | 'ready';
}

export interface ImprovementProposal {
  id: string;
  clusterId: string;
  title: string;
  summary: string;
  modelId: string;
  modelName: string;
  repository: string;
  targetFile: 'AGENTS.md' | '.cursorrules' | 'CLAUDE.md' | 'AGENT_RULES.md' | 'SYSTEM_PROMPT.md';
  occurrences: number;
  conversations: number;
  kind: SignalKind;
  ruleSnippet: string;
  diffBefore: string;
  diffAfter: string;
  status: 'pending' | 'applied' | 'dismissed';
  detectedAt: string;
}

export interface DailySignalPoint {
  dateLabel: string;
  correctionsPct: number;
  steeringPct: number;
  frustrationPct: number;
  messageCount: number;
}

export interface SignalRatesSummary {
  correctionsPct: number;
  steeringPct: number;
  frustrationPct: number;
  correctionsCount: number;
  steeringCount: number;
  frustrationCount: number;
}

export interface SignalPage {
  frictionSignals: FrictionSignal[];
  nextSignalCursor: string | null;
}

export interface ImprovementsBundle extends SignalPage {
  baselineId: string;
  signalClusters: SignalCluster[];
  improvementProposals: ImprovementProposal[];
  totalAnalyzedMessages: number;
  dailySignalSeries: DailySignalPoint[];
  signalRates: SignalRatesSummary;
  feedbackLog: Array<{ id: string; text: string; submittedAt: string }>;
}

export interface JobSignalInput {
  eventId: string;
  conversationId: string;
  repository: string;
  type: SignalKind;
  message: string;
}

export function shouldProposeImprovement(occurrences: number, conversations: number): boolean {
  return occurrences >= 3 && conversations >= 2;
}

/**
 * Computes percentage share of messages triggering each friction signal kind.
 */
export function computeSignalRates(
  signals: FrictionSignal[],
  totalMessages: number
): SignalRatesSummary {
  const correctionsCount = signals.filter(s => s.kind === 'correction').length;
  const steeringCount = signals.filter(s => s.kind === 'steering').length;
  const frustrationCount = signals.filter(s => s.kind === 'frustration').length;
  return computeSignalRatesFromCounts({ correctionsCount, steeringCount, frustrationCount }, totalMessages);
}

export function computeSignalRatesFromCounts(
  counts: Pick<SignalRatesSummary, 'correctionsCount' | 'steeringCount' | 'frustrationCount'>,
  totalMessages: number
): SignalRatesSummary {
  const toPct = (count: number) => totalMessages > 0 ? Math.min(100, Math.round((count / totalMessages) * 1000) / 10) : 0;

  return {
    ...counts,
    correctionsPct: toPct(counts.correctionsCount),
    steeringPct: toPct(counts.steeringCount),
    frustrationPct: toPct(counts.frustrationCount),
  };
}

/**
 * Summarizes signal counts and active clusters.
 */
export function summarizeImprovementMetrics(
  signals: FrictionSignal[],
  clusters: SignalCluster[],
  proposals: ImprovementProposal[]
): {
  signalsFound: number;
  clustersForming: number;
  pendingImprovements: number;
  appliedImprovements: number;
} {
  return {
    signalsFound: signals.length,
    clustersForming: clusters.filter(c => c.status === 'forming').length,
    pendingImprovements: proposals.filter(p => p.status === 'pending').length,
    appliedImprovements: proposals.filter(p => p.status === 'applied').length,
  };
}

/**
 * Applies a developer decision ('applied' or 'dismissed') to an improvement proposal.
 */
export function applyImprovementDecision(
  proposals: ImprovementProposal[],
  proposalId: string,
  decision: 'applied' | 'dismissed'
): ImprovementProposal[] {
  return proposals.map(p => (p.id === proposalId ? { ...p, status: decision } : p));
}

/**
 * Converts a numeric series into SVG polyline coordinate string.
 */
export function buildChartPolylinePoints(
  values: number[],
  width: number,
  height: number,
  maxValue: number
): string {
  if (values.length === 0) return '';
  if (values.length === 1) {
    const y = height - (Math.min(values[0], maxValue) / (maxValue || 1)) * height;
    return `0,${y.toFixed(1)} ${width},${y.toFixed(1)}`;
  }

  const safeMax = maxValue > 0 ? maxValue : 1;
  return values
    .map((val, idx) => {
      const x = (idx / (values.length - 1)) * width;
      const clamped = Math.max(0, Math.min(val, safeMax));
      const y = height - (clamped / safeMax) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}
