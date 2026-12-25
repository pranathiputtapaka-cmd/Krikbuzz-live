import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hashPassword } from './auth.ts';
import { bucketForRuns, scorePrediction } from './cricket.ts';
import type {
  BallRecord,
  ChatMessage,
  ExtraType,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  MatchStatus,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
  StoredUser,
  UserRole,
} from './types.ts';

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'krikbuzz.db');
const dbPath = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : DEFAULT_DB_PATH;

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Schema migration
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    series TEXT NOT NULL,
    venue TEXT NOT NULL,
    format TEXT NOT NULL,
    overs_limit INTEGER NOT NULL,
    team_a_json TEXT NOT NULL,
    team_b_json TEXT NOT NULL,
    toss_winner TEXT NOT NULL,
    toss_decision TEXT NOT NULL CHECK (toss_decision IN ('bat', 'bowl')),
    status TEXT NOT NULL CHECK (status IN ('live', 'innings_break', 'completed')),
    current_innings INTEGER NOT NULL CHECK (current_innings IN (1, 2)),
    target INTEGER,
    result TEXT,
    edition INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS balls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    edition INTEGER NOT NULL DEFAULT 1,
    seq INTEGER NOT NULL,
    innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
    over_num INTEGER NOT NULL,
    ball_in_over INTEGER NOT NULL,
    legal_ball INTEGER NOT NULL,
    batting_team TEXT NOT NULL,
    bowling_team TEXT NOT NULL,
    batter TEXT NOT NULL,
    non_striker TEXT NOT NULL,
    bowler TEXT NOT NULL,
    runs_batter INTEGER NOT NULL,
    extras INTEGER NOT NULL DEFAULT 0,
    extra_type TEXT,
    total_runs INTEGER NOT NULL,
    is_wicket INTEGER NOT NULL DEFAULT 0,
    wicket_type TEXT,
    dismissed_batter TEXT,
    commentary TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (match_id, seq),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);
  CREATE INDEX IF NOT EXISTS idx_balls_match_edition ON balls (match_id, edition, seq);

  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    edition INTEGER NOT NULL DEFAULT 1,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
    over_num INTEGER NOT NULL,
    bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
    actual_runs INTEGER,
    actual_bucket TEXT,
    points INTEGER,
    scored INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (match_id, edition, user_id, innings, over_num),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions (match_id, edition, innings, over_num);

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    user_role TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_chat_match_id ON chat_messages (match_id, id DESC);

  CREATE TABLE IF NOT EXISTS innings_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    edition INTEGER NOT NULL DEFAULT 1,
    innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
    batting_team TEXT NOT NULL,
    score_line TEXT NOT NULL,
    summary TEXT NOT NULL,
    highlights_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (match_id, edition, innings),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
  );
`);

function mapMatch(row: Record<string, unknown>): MatchRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    series: String(row.series),
    venue: String(row.venue),
    format: String(row.format),
    oversLimit: Number(row.overs_limit),
    teamA: JSON.parse(String(row.team_a_json)),
    teamB: JSON.parse(String(row.team_b_json)),
    tossWinner: String(row.toss_winner),
    tossDecision: row.toss_decision as 'bat' | 'bowl',
    status: row.status as MatchStatus,
    currentInnings: Number(row.current_innings) as 1 | 2,
    target: row.target === null ? null : Number(row.target),
    result: row.result === null ? null : String(row.result),
    edition: Number(row.edition),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapBall(row: Record<string, unknown>): BallRecord {
  return {
    id: Number(row.id),
    matchId: String(row.match_id),
    edition: Number(row.edition),
    seq: Number(row.seq),
    innings: Number(row.innings) as 1 | 2,
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    legalBall: Boolean(row.legal_ball),
    battingTeam: String(row.batting_team),
    bowlingTeam: String(row.bowling_team),
    batter: String(row.batter),
    nonStriker: String(row.non_striker),
    bowler: String(row.bowler),
    runsBatter: Number(row.runs_batter),
    extras: Number(row.extras),
    extraType: (row.extra_type as ExtraType) ?? null,
    totalRuns: Number(row.total_runs),
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type === null ? null : String(row.wicket_type),
    dismissedBatter: row.dismissed_batter === null ? null : String(row.dismissed_batter),
    commentary: row.commentary === null ? null : String(row.commentary),
    createdAt: String(row.created_at),
  };
}

function mapUser(row: Record<string, unknown>): StoredUser {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    passwordHash: String(row.password_hash),
    role: row.role as UserRole,
    createdAt: String(row.created_at),
  };
}

// Users repository
export function createUser(email: string, password: string, name: string, role: UserRole = 'fan'): PublicUser {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const normalizedEmail = email.trim().toLowerCase();
  const trimmedName = name.trim();
  const passwordHash = hashPassword(password);
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, normalizedEmail, trimmedName, passwordHash, role, now);
  return { id, email: normalizedEmail, name: trimmedName, role, createdAt: now };
}

export function findUserByEmail(email: string): StoredUser | null {
  const row = db
    .prepare(`SELECT * FROM users WHERE email = ?`)
    .get(email.trim().toLowerCase()) as Record<string, unknown> | undefined;
  return row ? mapUser(row) : null;
}

export function findUserById(id: string): PublicUser | null {
  const row = db
    .prepare(`SELECT id, email, name, role, created_at FROM users WHERE id = ?`)
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    role: row.role as UserRole,
    createdAt: String(row.created_at),
  };
}

export function countAdmins(): number {
  const row = db.prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'`).get() as { cnt: number };
  return row.cnt;
}

export function upsertEnvAdminIfConfigured(): void {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword || adminPassword.length < 6) return;
  const existing = findUserByEmail(adminEmail);
  if (existing) {
    db.prepare(`UPDATE users SET role = 'admin', password_hash = ? WHERE id = ?`).run(
      hashPassword(adminPassword),
      existing.id,
    );
  } else {
    createUser(adminEmail, adminPassword, 'Match Admin', 'admin');
  }
}

// Matches repository
export function listMatches(): MatchRecord[] {
  const rows = db
    .prepare(`SELECT * FROM matches ORDER BY CASE WHEN id = 'demo' THEN 0 WHEN status = 'live' THEN 1 ELSE 2 END, updated_at DESC`)
    .all() as Record<string, unknown>[];
  return rows.map(mapMatch);
}

export function getMatch(id: string): MatchRecord | null {
  const row = db.prepare(`SELECT * FROM matches WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  return row ? mapMatch(row) : null;
}

export function updateMatchState(
  matchId: string,
  patch: Partial<Pick<MatchRecord, 'status' | 'currentInnings' | 'target' | 'result' | 'edition'>>,
): MatchRecord {
  const current = getMatch(matchId);
  if (!current) throw new Error(`Match not found: ${matchId}`);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE matches
     SET status = ?, current_innings = ?, target = ?, result = ?, edition = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.status ?? current.status,
    patch.currentInnings ?? current.currentInnings,
    patch.target !== undefined ? patch.target : current.target,
    patch.result !== undefined ? patch.result : current.result,
    patch.edition ?? current.edition,
    now,
    matchId,
  );
  return getMatch(matchId)!;
}

// Balls repository
export function getNextSeq(matchId: string): number {
  const row = db
    .prepare(`SELECT COALESCE(MAX(seq), 0) as max_seq FROM balls WHERE match_id = ?`)
    .get(matchId) as { max_seq: number };
  return row.max_seq + 1;
}

export function getBallsSince(matchId: string, sinceSeq = 0): BallRecord[] {
  const safeSince = Math.max(0, Math.floor(sinceSeq));
  const rows = db
    .prepare(`SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC`)
    .all(matchId, safeSince) as Record<string, unknown>[];
  return rows.map(mapBall);
}

export function getCurrentEditionBalls(matchId: string, edition: number): BallRecord[] {
  const rows = db
    .prepare(`SELECT * FROM balls WHERE match_id = ? AND edition = ? ORDER BY seq ASC`)
    .all(matchId, edition) as Record<string, unknown>[];
  return rows.map(mapBall);
}

export const insertBallTx = db.transaction(
  (input: Omit<BallRecord, 'id' | 'seq' | 'createdAt'>): BallRecord => {
    const seq = getNextSeq(input.matchId);
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO balls (
          match_id, edition, seq, innings, over_num, ball_in_over, legal_ball,
          batting_team, bowling_team, batter, non_striker, bowler,
          runs_batter, extras, extra_type, total_runs,
          is_wicket, wicket_type, dismissed_batter, commentary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.matchId,
        input.edition,
        seq,
        input.innings,
        input.over,
        input.ballInOver,
        input.legalBall ? 1 : 0,
        input.battingTeam,
        input.bowlingTeam,
        input.batter,
        input.nonStriker,
        input.bowler,
        input.runsBatter,
        input.extras,
        input.extraType,
        input.totalRuns,
        input.isWicket ? 1 : 0,
        input.wicketType,
        input.dismissedBatter,
        input.commentary,
        now,
      );
    db.prepare(`UPDATE matches SET updated_at = ? WHERE id = ?`).run(now, input.matchId);
    const row = db.prepare(`SELECT * FROM balls WHERE id = ?`).get(res.lastInsertRowid) as Record<string, unknown>;
    return mapBall(row);
  },
);

export function updateBallCommentary(matchId: string, seq: number, commentary: string): void {
  db.prepare(`UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?`).run(commentary, matchId, seq);
}

// Predictions & leaderboard repository
export function createPrediction(params: {
  matchId: string;
  edition: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}): PredictionRecord {
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO predictions (match_id, edition, user_id, user_name, innings, over_num, bucket, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      params.matchId,
      params.edition,
      params.userId,
      params.userName,
      params.innings,
      params.over,
      params.bucket,
      now,
    );
  const row = db
    .prepare(`SELECT * FROM predictions WHERE id = ?`)
    .get(res.lastInsertRowid) as Record<string, unknown>;
  return mapPrediction(row);
}

function mapPrediction(row: Record<string, unknown>): PredictionRecord {
  return {
    id: Number(row.id),
    matchId: String(row.match_id),
    edition: Number(row.edition),
    userId: String(row.user_id),
    userName: String(row.user_name),
    innings: Number(row.innings) as 1 | 2,
    over: Number(row.over_num),
    bucket: row.bucket as PredictionBucket,
    actualRuns: row.actual_runs === null ? null : Number(row.actual_runs),
    actualBucket: row.actual_bucket === null ? null : (row.actual_bucket as PredictionBucket),
    points: row.points === null ? null : Number(row.points),
    scored: Boolean(row.scored),
    createdAt: String(row.created_at),
  };
}

export function getUserPredictions(matchId: string, edition: number, userId: string): PredictionRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM predictions
       WHERE match_id = ? AND edition = ? AND user_id = ?
       ORDER BY innings DESC, over_num DESC`,
    )
    .all(matchId, edition, userId) as Record<string, unknown>[];
  return rows.map(mapPrediction);
}

export function scorePredictionsForOver(
  matchId: string,
  edition: number,
  innings: 1 | 2,
  over: number,
  actualRuns: number,
): { scoredCount: number; actualBucket: PredictionBucket } {
  const pending = db
    .prepare(
      `SELECT * FROM predictions
       WHERE match_id = ? AND edition = ? AND innings = ? AND over_num = ? AND scored = 0`,
    )
    .all(matchId, edition, innings, over) as Record<string, unknown>[];

  const actualBucket = bucketForRuns(actualRuns);
  if (pending.length === 0) return { scoredCount: 0, actualBucket };

  const updateStmt = db.prepare(
    `UPDATE predictions
     SET actual_runs = ?, actual_bucket = ?, points = ?, scored = 1
     WHERE id = ?`,
  );

  const runBatch = db.transaction(() => {
    for (const row of pending) {
      const scored = scorePrediction(row.bucket as PredictionBucket, actualRuns);
      updateStmt.run(actualRuns, scored.actualBucket, scored.points, Number(row.id));
    }
  });
  runBatch();

  return { scoredCount: pending.length, actualBucket };
}

export function getLeaderboard(matchId: string): LeaderboardEntry[] {
  const rows = db
    .prepare(
      `SELECT
         user_id,
         MAX(user_name) as user_name,
         COALESCE(SUM(CASE WHEN scored = 1 THEN points ELSE 0 END), 0) as total_points,
         SUM(CASE WHEN scored = 1 AND points = 10 THEN 1 ELSE 0 END) as exact_hits,
         SUM(CASE WHEN scored = 1 AND points = 3 THEN 1 ELSE 0 END) as adjacent_hits,
         COUNT(*) as total_predictions,
         SUM(CASE WHEN scored = 1 THEN 1 ELSE 0 END) as scored_predictions
       FROM predictions
       WHERE match_id = ?
       GROUP BY user_id
       ORDER BY total_points DESC, exact_hits DESC, adjacent_hits DESC, total_predictions ASC, user_name ASC`,
    )
    .all(matchId) as Array<Record<string, unknown>>;

  return rows.map((row, idx) => ({
    rank: idx + 1,
    userId: String(row.user_id),
    name: String(row.user_name),
    points: Number(row.total_points),
    exactHits: Number(row.exact_hits),
    adjacentHits: Number(row.adjacent_hits),
    totalPredictions: Number(row.total_predictions),
    scoredPredictions: Number(row.scored_predictions),
  }));
}

// Chat repository
export function insertChatMessage(params: {
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
}): ChatMessage {
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO chat_messages (match_id, user_id, user_name, user_role, text, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(params.matchId, params.userId, params.userName, params.userRole, params.text, now);
  return {
    id: Number(res.lastInsertRowid),
    matchId: params.matchId,
    userId: params.userId,
    userName: params.userName,
    userRole: params.userRole,
    text: params.text,
    createdAt: now,
  };
}

export function getRecentChatMessages(matchId: string, limit = 50): ChatMessage[] {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
  const rows = db
    .prepare(
      `SELECT * FROM chat_messages
       WHERE match_id = ?
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(matchId, safeLimit) as Record<string, unknown>[];
  return rows.reverse().map((r) => ({
    id: Number(r.id),
    matchId: String(r.match_id),
    userId: String(r.user_id),
    userName: String(r.user_name),
    userRole: r.user_role as UserRole,
    text: String(r.text),
    createdAt: String(r.created_at),
  }));
}

// Innings summaries repository (G2)
export function saveInningsSummary(params: {
  matchId: string;
  edition: number;
  innings: 1 | 2;
  battingTeam: string;
  scoreLine: string;
  summary: string;
  highlights: string[];
}): InningsSummaryRecord {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO innings_summaries (match_id, edition, innings, batting_team, score_line, summary, highlights_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    params.matchId,
    params.edition,
    params.innings,
    params.battingTeam,
    params.scoreLine,
    params.summary,
    JSON.stringify(params.highlights),
    now,
  );
  const row = db
    .prepare(
      `SELECT * FROM innings_summaries WHERE match_id = ? AND edition = ? AND innings = ?`,
    )
    .get(params.matchId, params.edition, params.innings) as Record<string, unknown>;
  return mapSummary(row);
}

function mapSummary(row: Record<string, unknown>): InningsSummaryRecord {
  return {
    id: Number(row.id),
    matchId: String(row.match_id),
    edition: Number(row.edition),
    innings: Number(row.innings) as 1 | 2,
    battingTeam: String(row.batting_team),
    scoreLine: String(row.score_line),
    summary: String(row.summary),
    highlights: JSON.parse(String(row.highlights_json)),
    createdAt: String(row.created_at),
  };
}

export function getInningsSummaries(matchId: string, edition: number): InningsSummaryRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM innings_summaries
       WHERE match_id = ? AND edition = ?
       ORDER BY innings ASC`,
    )
    .all(matchId, edition) as Record<string, unknown>[];
  return rows.map(mapSummary);
}

// Seed initial matches & rich starter data
export function seedDatabaseIfEmpty(): void {
  upsertEnvAdminIfConfigured();

  const existingDemo = getMatch('demo');
  if (existingDemo) return;

  const now = new Date().toISOString();

  const insertMatch = db.prepare(
    `INSERT INTO matches (
      id, title, series, venue, format, overs_limit,
      team_a_json, team_b_json, toss_winner, toss_decision,
      status, current_innings, target, result, edition, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const indiaTeam = {
    name: 'India',
    shortName: 'IND',
    color: '#1D4ED8',
    players: [
      'Rohit Sharma',
      'Yashasvi Jaiswal',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Kuldeep Yadav',
    ],
    bowlers: ['Jasprit Bumrah', 'Arshdeep Singh', 'Hardik Pandya', 'Kuldeep Yadav', 'Axar Patel'],
  };

  const ausTeam = {
    name: 'Australia',
    shortName: 'AUS',
    color: '#D97706',
    players: [
      'Travis Head',
      'Mitchell Marsh',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Josh Inglis',
      'Tim David',
      'Matthew Wade',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: ['Mitchell Starc', 'Josh Hazlewood', 'Pat Cummins', 'Adam Zampa', 'Glenn Maxwell'],
  };

  // Match 1: Always-live looping T8 demo match
  insertMatch.run(
    'demo',
    'India vs Australia',
    'Krikbuzz Live T8 Series · Match 1',
    'Wankhede Stadium, Mumbai',
    'T8',
    8,
    JSON.stringify(indiaTeam),
    JSON.stringify(ausTeam),
    'India',
    'bat',
    'live',
    1,
    null,
    null,
    1,
    now,
    now,
  );

  // Match 2: Secondary live franchise match (admin-driven via /simulate)
  const mumbaiTeam = {
    name: 'Mumbai Mavericks',
    shortName: 'MUM',
    color: '#0369A1',
    players: [
      'Ishan Kishan',
      'Rohit Sharma',
      'Suryakumar Yadav',
      'Tilak Varma',
      'Hardik Pandya',
      'Tim David',
      'Nehal Wadhera',
      'Jasprit Bumrah',
      'Piyush Chawla',
      'Gerald Coetzee',
      'Akash Madhwal',
    ],
    bowlers: ['Jasprit Bumrah', 'Gerald Coetzee', 'Hardik Pandya', 'Piyush Chawla'],
  };
  const blrTeam = {
    name: 'Bengaluru Blazers',
    shortName: 'BLR',
    color: '#BE123C',
    players: [
      'Virat Kohli',
      'Faf du Plessis',
      'Rajat Patidar',
      'Glenn Maxwell',
      'Cameron Green',
      'Dinesh Karthik',
      'Mahipal Lomror',
      'Mohammed Siraj',
      'Yash Dayal',
      'Lockie Ferguson',
      'Karn Sharma',
    ],
    bowlers: ['Mohammed Siraj', 'Lockie Ferguson', 'Yash Dayal', 'Glenn Maxwell'],
  };

  insertMatch.run(
    'ipl-m42',
    'Mumbai Mavericks vs Bengaluru Blazers',
    'Premier T20 League · Match 42',
    'M. Chinnaswamy Stadium, Bengaluru',
    'T6',
    6,
    JSON.stringify(mumbaiTeam),
    JSON.stringify(blrTeam),
    'Bengaluru Blazers',
    'bat',
    'live',
    2,
    62,
    null,
    1,
    now,
    now,
  );

  // Match 3: Completed thriller
  const saTeam = {
    name: 'South Africa',
    shortName: 'RSA',
    color: '#047857',
    players: [
      'Quinton de Kock',
      'Reeza Hendricks',
      'Aiden Markram',
      'Tristan Stubbs',
      'Heinrich Klaasen',
      'David Miller',
      'Marco Jansen',
      'Keshav Maharaj',
      'Kagiso Rabada',
      'Anrich Nortje',
      'Tabraiz Shamsi',
    ],
    bowlers: ['Kagiso Rabada', 'Anrich Nortje', 'Marco Jansen', 'Keshav Maharaj'],
  };

  insertMatch.run(
    'wc-final',
    'India vs South Africa',
    'Champions T6 Final',
    'Kensington Oval, Bridgetown',
    'T6',
    6,
    JSON.stringify(indiaTeam),
    JSON.stringify(saTeam),
    'India',
    'bat',
    'completed',
    2,
    59,
    'India won by 7 runs',
    1,
    now,
    now,
  );

  // Seed initial 14 balls into demo match (2.1 overs) so the board is instantly vibrant
  const demoSeedBalls: Array<Omit<BallRecord, 'id' | 'seq' | 'createdAt'>> = [
    { matchId: 'demo', edition: 1, innings: 1, over: 1, ballInOver: 1, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Starc pitches full outside off and Rohit threads it past cover for four.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 1, ballInOver: 2, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc', runsBatter: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Tight back-of-a-length line from Starc, defended crisply back down the pitch.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 1, ballInOver: 3, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Short ball dispatched over square leg — trademark Rohit pull for six.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 1, ballInOver: 4, legalBall: false, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc', runsBatter: 0, extras: 1, extraType: 'WD', totalRuns: 1, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Strays down the leg side, called wide by the umpire.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 1, ballInOver: 4, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Yashasvi Jaiswal', bowler: 'Mitchell Starc', runsBatter: 1, extras: 0, extraType: null, totalRuns: 1, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Rohit tucks it behind square for a sharp single.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 1, ballInOver: 5, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Yashasvi Jaiswal', nonStriker: 'Rohit Sharma', bowler: 'Mitchell Starc', runsBatter: 2, extras: 0, extraType: null, totalRuns: 2, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Jaiswal leans into a drive through mid-off and comes back for two.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 1, ballInOver: 6, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Yashasvi Jaiswal', nonStriker: 'Rohit Sharma', bowler: 'Mitchell Starc', runsBatter: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, wicketType: 'caught', dismissedBatter: 'Yashasvi Jaiswal', commentary: 'Wicket! Starc hits the seam and Jaiswal edges behind to bring Virat Kohli in.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 2, ballInOver: 1, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Josh Hazlewood', runsBatter: 1, extras: 0, extraType: null, totalRuns: 1, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Hazlewood starts on a testing length; Rohit guides a single to third man.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 2, ballInOver: 2, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Josh Hazlewood', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Kohli opens his account with a classic cover drive racing to the rope.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 2, ballInOver: 3, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Josh Hazlewood', runsBatter: 1, extras: 0, extraType: null, totalRuns: 1, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Quick wristy single into the mid-wicket pocket.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 2, ballInOver: 4, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Josh Hazlewood', runsBatter: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Dot ball as Hazlewood climbs sharply off a good length.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 2, ballInOver: 5, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Josh Hazlewood', runsBatter: 2, extras: 0, extraType: null, totalRuns: 2, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Worked cleanly through deep square leg for a comfortable brace.' },
    { matchId: 'demo', edition: 1, innings: 1, over: 2, ballInOver: 6, legalBall: true, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Josh Hazlewood', runsBatter: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Disciplined final delivery holds its line outside off; 8 runs off over 2.' },
  ];
  for (const b of demoSeedBalls) {
    insertBallTx(b);
  }

  // Seed secondary live match (Mumbai chasing 62 in 6 overs, 2.0 done)
  const iplSeed: Array<Omit<BallRecord, 'id' | 'seq' | 'createdAt'>> = [
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 1, ballInOver: 1, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Jasprit Bumrah', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Kohli starts cleanly with a boundary through extra cover.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 1, ballInOver: 2, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Jasprit Bumrah', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Whipped over deep mid-wicket for a flat six.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 1, ballInOver: 3, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Jasprit Bumrah', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Back-to-back sixes, clearing long-on with ease.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 1, ballInOver: 4, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Jasprit Bumrah', runsBatter: 1, extras: 0, extraType: null, totalRuns: 1, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Rotates strike to Faf down to long-off.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 1, ballInOver: 5, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Faf du Plessis', nonStriker: 'Virat Kohli', bowler: 'Jasprit Bumrah', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Faf slashes behind point for four.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 1, ballInOver: 6, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Faf du Plessis', nonStriker: 'Virat Kohli', bowler: 'Jasprit Bumrah', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: '25 off the opening over at Chinnaswamy.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 2, ballInOver: 1, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Gerald Coetzee', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Kohli launches straight back over the bowler for six.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 2, ballInOver: 2, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Gerald Coetzee', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Another maximum takes Kohli past thirty.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 2, ballInOver: 3, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Gerald Coetzee', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Clean strike into the top tier.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 2, ballInOver: 4, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Gerald Coetzee', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Four sixes in a row at Bengaluru.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 2, ballInOver: 5, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Gerald Coetzee', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Five sixes in the over from Kohli.' },
    { matchId: 'ipl-m42', edition: 1, innings: 1, over: 2, ballInOver: 6, legalBall: true, battingTeam: 'Bengaluru Blazers', bowlingTeam: 'Mumbai Mavericks', batter: 'Virat Kohli', nonStriker: 'Faf du Plessis', bowler: 'Gerald Coetzee', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Blazers finish on 61 from 2.0 overs.' },
    { matchId: 'ipl-m42', edition: 1, innings: 2, over: 1, ballInOver: 1, legalBall: true, battingTeam: 'Mumbai Mavericks', bowlingTeam: 'Bengaluru Blazers', batter: 'Ishan Kishan', nonStriker: 'Rohit Sharma', bowler: 'Mohammed Siraj', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Kishan punches a crisp boundary through cover.' },
    { matchId: 'ipl-m42', edition: 1, innings: 2, over: 1, ballInOver: 2, legalBall: true, battingTeam: 'Mumbai Mavericks', bowlingTeam: 'Bengaluru Blazers', batter: 'Ishan Kishan', nonStriker: 'Rohit Sharma', bowler: 'Mohammed Siraj', runsBatter: 1, extras: 0, extraType: null, totalRuns: 1, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Tucked off the pads to fine leg for one.' },
    { matchId: 'ipl-m42', edition: 1, innings: 2, over: 1, ballInOver: 3, legalBall: true, battingTeam: 'Mumbai Mavericks', bowlingTeam: 'Bengaluru Blazers', batter: 'Rohit Sharma', nonStriker: 'Ishan Kishan', bowler: 'Mohammed Siraj', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Rohit answers with a towering pull over deep square.' },
  ];
  for (const b of iplSeed) {
    insertBallTx(b);
  }

  // Seed completed match (India vs South Africa)
  const wcSeed: Array<Omit<BallRecord, 'id' | 'seq' | 'createdAt'>> = [
    { matchId: 'wc-final', edition: 1, innings: 1, over: 1, ballInOver: 1, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Marco Jansen', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Kohli starts the final with a glorious straight drive.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 1, ballInOver: 2, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Marco Jansen', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Pulled clean over backward square for six.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 1, ballInOver: 3, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Marco Jansen', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Lofted over extra cover with pure timing.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 1, ballInOver: 4, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Marco Jansen', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Slashed past point for four more.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 1, ballInOver: 5, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Marco Jansen', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Massive six down the ground.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 1, ballInOver: 6, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Marco Jansen', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: '32 runs from the first over.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 2, ballInOver: 1, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Kagiso Rabada', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Rohit joins in with a crisp pull.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 2, ballInOver: 2, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Kagiso Rabada', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Slogged high over cow corner for six.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 2, ballInOver: 3, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Kagiso Rabada', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Drilled straight past mid-on.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 2, ballInOver: 4, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Kagiso Rabada', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Over mid-wicket for another maximum.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 2, ballInOver: 5, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Kagiso Rabada', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'India cruising past fifty inside two overs.' },
    { matchId: 'wc-final', edition: 1, innings: 1, over: 2, ballInOver: 6, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Kagiso Rabada', runsBatter: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, wicketType: 'bowled', dismissedBatter: 'Rohit Sharma', commentary: 'Rabada sneaks a yorker through at the death of the innings. India post 58.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 1, ballInOver: 1, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'Heinrich Klaasen', nonStriker: 'David Miller', bowler: 'Jasprit Bumrah', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Klaasen launches Bumrah down the ground.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 1, ballInOver: 2, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'Heinrich Klaasen', nonStriker: 'David Miller', bowler: 'Jasprit Bumrah', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Another towering strike into the sight screen.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 1, ballInOver: 3, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'Heinrich Klaasen', nonStriker: 'David Miller', bowler: 'Jasprit Bumrah', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Powered to the deep mid-wicket fence.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 1, ballInOver: 4, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'Heinrich Klaasen', nonStriker: 'David Miller', bowler: 'Jasprit Bumrah', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'South Africa right in the hunt.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 1, ballInOver: 5, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'Heinrich Klaasen', nonStriker: 'David Miller', bowler: 'Jasprit Bumrah', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: '28 off the first five balls.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 1, ballInOver: 6, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'Heinrich Klaasen', nonStriker: 'David Miller', bowler: 'Jasprit Bumrah', runsBatter: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, wicketType: 'bowled', dismissedBatter: 'Heinrich Klaasen', commentary: 'Bumrah strikes back! Reverse-swinging yorker rattles off-stump.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 2, ballInOver: 1, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'David Miller', nonStriker: 'Tristan Stubbs', bowler: 'Arshdeep Singh', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Miller swings cleanly over long-on.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 2, ballInOver: 2, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'David Miller', nonStriker: 'Tristan Stubbs', bowler: 'Arshdeep Singh', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Cut hard to the backward point fence.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 2, ballInOver: 3, legalBall: true, battingTeam: 'India', bowlingTeam: 'South Africa', batter: 'David Miller', nonStriker: 'Tristan Stubbs', bowler: 'Arshdeep Singh', runsBatter: 6, extras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Six more over square leg.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 2, ballInOver: 4, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'David Miller', nonStriker: 'Tristan Stubbs', bowler: 'Arshdeep Singh', runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Edge runs fine to third man for four.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 2, ballInOver: 5, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'David Miller', nonStriker: 'Tristan Stubbs', bowler: 'Arshdeep Singh', runsBatter: 3, extras: 0, extraType: null, totalRuns: 3, isWicket: false, wicketType: null, dismissedBatter: null, commentary: 'Suryakumar pulls it back on the boundary rope to keep it to three.' },
    { matchId: 'wc-final', edition: 1, innings: 2, over: 2, ballInOver: 6, legalBall: true, battingTeam: 'South Africa', bowlingTeam: 'India', batter: 'Tristan Stubbs', nonStriker: 'David Miller', bowler: 'Arshdeep Singh', runsBatter: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, wicketType: 'caught', dismissedBatter: 'Tristan Stubbs', commentary: 'India defend 58 and seal a dramatic 7-run victory.' },
  ];
  for (const b of wcSeed) {
    insertBallTx(b);
  }
  // Fix battingTeam typo on wcSeed ball 21 cleanly
  db.prepare(`UPDATE balls SET batting_team = 'South Africa', bowling_team = 'India' WHERE match_id = 'wc-final' AND innings = 2`).run();

  saveInningsSummary({
    matchId: 'wc-final',
    edition: 1,
    innings: 1,
    battingTeam: 'India',
    scoreLine: '58/1 (2.0 ov)',
    summary: 'India surged to 58/1 as Virat Kohli and Rohit Sharma dominated the bowling attack across both overs.',
    highlights: [
      'Virat Kohli hammered 32* off 6 balls with four sixes in the opening over.',
      'Rohit Sharma smashed 26 off 6 balls before falling to a Rabada yorker on the final ball.',
      'India scored 32 off over 1 and 26 off over 2 to set South Africa a target of 59.',
    ],
  });
  saveInningsSummary({
    matchId: 'wc-final',
    edition: 1,
    innings: 2,
    battingTeam: 'South Africa',
    scoreLine: '51/2 (2.0 ov)',
    summary: 'South Africa fell 7 runs short despite fierce hitting from Heinrich Klaasen and David Miller.',
    highlights: [
      'Heinrich Klaasen struck 28 off 6 before Jasprit Bumrah bowled him on the last ball of over 1.',
      'David Miller kept the chase alive with 23* off 5 deliveries.',
      'Arshdeep Singh held his nerve on the final delivery to seal a 7-run victory for India.',
    ],
  });

  // Seed a couple of friendly community chat messages in demo (no fake credentials)
  insertChatMessage({
    matchId: 'demo',
    userId: 'system-host',
    userName: 'Match Desk',
    userRole: 'admin',
    text: 'Welcome to Krikbuzz Live! Predict the next over runs bucket before it begins and ask the match anything.',
  });
}
