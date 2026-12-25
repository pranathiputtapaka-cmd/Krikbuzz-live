import type { BallRecord, InningsSummaryRecord, MatchScoreboard, MatchSummary } from '../types';

const CACHE_PREFIX = 'krikbuzz_scorecard_cache_v1_';

export interface CachedScorecardSnapshot {
  match: MatchSummary;
  scoreboard: MatchScoreboard;
  recentBalls: BallRecord[];
  inningsSummaries: InningsSummaryRecord[];
  savedAt: string;
}

/**
 * Persists non-sensitive public scorecard snapshots for offline PWA viewing.
 * Auth tokens are never stored here.
 */
export function saveScorecardSnapshot(matchId: string, snapshot: Omit<CachedScorecardSnapshot, 'savedAt'>): void {
  try {
    const payload: CachedScorecardSnapshot = {
      ...snapshot,
      recentBalls: snapshot.recentBalls.slice(-30),
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(`${CACHE_PREFIX}${matchId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadScorecardSnapshot(matchId: string): CachedScorecardSnapshot | null {
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${matchId}`);
    if (!raw) return null;
    return JSON.parse(raw) as CachedScorecardSnapshot;
  } catch {
    return null;
  }
}
