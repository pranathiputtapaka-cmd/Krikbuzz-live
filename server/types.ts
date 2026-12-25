export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface StoredUser extends PublicUser {
  passwordHash: string;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export type ExtraType = 'WD' | 'NB' | 'B' | 'LB' | null;

export type MatchStatus = 'live' | 'innings_break' | 'completed';

export interface MatchTeam {
  name: string;
  shortName: string;
  color: string;
  players: string[];
  bowlers: string[];
}

export interface MatchRecord {
  id: string;
  title: string;
  series: string;
  venue: string;
  format: string;
  oversLimit: number;
  teamA: MatchTeam;
  teamB: MatchTeam;
  tossWinner: string;
  tossDecision: 'bat' | 'bowl';
  status: MatchStatus;
  currentInnings: 1 | 2;
  target: number | null;
  result: string | null;
  edition: number;
  createdAt: string;
  updatedAt: string;
}

export interface BallRecord {
  id: number;
  matchId: string;
  edition: number;
  seq: number;
  innings: 1 | 2;
  over: number; // 1-indexed over number (e.g., 1 for 0.1..0.6)
  ballInOver: number; // 1..6 for legal balls (or current count for illegal)
  legalBall: boolean;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBatter: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  commentary: string | null;
  createdAt: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string;
  isOnStrike: boolean;
  isBatting: boolean;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
  isCurrent: boolean;
}

export interface FallOfWicket {
  wicketNumber: number;
  score: number;
  overs: string;
  batter: string;
  dismissal: string;
}

export interface OverSummary {
  innings: 1 | 2;
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  balls: Array<{
    seq: number;
    label: string;
    totalRuns: number;
    isWicket: boolean;
    extraType: ExtraType;
    runsBatter: number;
  }>;
  complete: boolean;
  bucket: PredictionBucket;
}

export interface Partnership {
  batterA: string;
  batterB: string;
  runs: number;
  balls: number;
  wicketNumber: number;
}

export interface InningsScoreboard {
  innings: 1 | 2;
  battingTeam: string;
  battingShort: string;
  bowlingTeam: string;
  bowlingShort: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  batters: BatterStats[];
  bowlers: BowlerStats[];
  fallOfWickets: FallOfWicket[];
  partnerships: Partnership[];
  overSummaries: OverSummary[];
}

export interface MatchScoreboard {
  matchId: string;
  edition: number;
  status: MatchStatus;
  currentInnings: 1 | 2;
  oversLimit: number;
  innings1: InningsScoreboard;
  innings2: InningsScoreboard;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  currentOverNumber: number; // 1-indexed over currently in progress, or completed over count if between overs
  nextOpenPredictionOver: number; // 1-indexed next over not yet started
  currentOverBalls: OverSummary['balls'];
  activeBatters: BatterStats[];
  activeBowler: BowlerStats | null;
  lastSeq: number;
  result: string | null;
  recentFormLabel: string;
}

export interface PredictionRecord {
  id: number;
  matchId: string;
  edition: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  scored: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalPredictions: number;
  scoredPredictions: number;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface InningsSummaryRecord {
  id: number;
  matchId: string;
  edition: number;
  innings: 1 | 2;
  battingTeam: string;
  scoreLine: string;
  summary: string;
  highlights: string[];
  createdAt: string;
}
