import type {
  AskResponse,
  BallRecord,
  ChatMessage,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchScoreboard,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  User,
} from '../types';

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfterMs?: number;

  constructor(message: string, status: number, code?: string, retryAfterMs?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

async function request<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      data?.error || `Request failed (${res.status})`,
      res.status,
      data?.code,
      data?.retryAfterMs,
    );
  }
  return data as T;
}

export const api = {
  signup(email: string, password: string, name: string) {
    return request<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },
  login(email: string, password: string) {
    return request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },
  getAdminStatus() {
    return request<{ hasAdmin: boolean; envConfigured: boolean }>('/api/auth/admin-status');
  },
  claimAdmin(email: string, password: string, name: string) {
    return request<{ token: string; user: User }>('/api/auth/claim-admin', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },
  listMatches() {
    return request<{ matches: MatchSummary[] }>('/api/matches');
  },
  getMatchDetail(matchId: string) {
    return request<{
      match: MatchSummary;
      scoreboard: MatchScoreboard;
      inningsSummaries: InningsSummaryRecord[];
      connectedFans: number;
      simulator: { paused: boolean; intervalMs: number };
    }>(`/api/matches/${encodeURIComponent(matchId)}`);
  },
  getBallsSince(matchId: string, since = 0) {
    return request<{ balls: BallRecord[]; lastSeq: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    );
  },
  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      {},
      token,
    );
  },
  submitPrediction(
    matchId: string,
    payload: { innings: 1 | 2; over: number; bucket: PredictionBucket },
    token: string,
  ) {
    return request<{ prediction: PredictionRecord; leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },
  getChat(matchId: string) {
    return request<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`,
    );
  },
  sendChat(matchId: string, text: string, token: string) {
    return request<{ message: ChatMessage; remainingQuota: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      token,
    );
  },
  askMatch(matchId: string, question: string, token?: string | null) {
    return request<AskResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) },
      token,
    );
  },
  simulate(
    matchId: string,
    payload: Record<string, unknown>,
    token: string,
  ) {
    return request<{ ball?: BallRecord; scoreboard?: MatchScoreboard; status?: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },
};
