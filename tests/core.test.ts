import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bucketForRuns,
  buildInningsScoreboard,
  calculateRunRate,
  calculateStrikeRate,
  formatOvers,
  scorePrediction,
} from '../server/cricket.ts';
import {
  SlidingWindowRateLimiter,
  hashPassword,
  signToken,
  verifyPassword,
  verifyToken,
} from '../server/auth.ts';
import { checkDeterministicAbuse, verifyNumbersGrounded } from '../server/ai.ts';
import type { BallRecord } from '../server/types.ts';

test('formatOvers counts legal balls only', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(14), '2.2');
});

test('run rate and strike rate precision', () => {
  assert.equal(calculateRunRate(0, 0), 0);
  assert.equal(calculateRunRate(18, 12), 9);
  assert.equal(calculateRunRate(25, 14), 10.71);
  assert.equal(calculateStrikeRate(0, 0), 0);
  assert.equal(calculateStrikeRate(30, 15), 200);
});

test('prediction bucket classification and scoring (10 exact, 3 adjacent, 0 miss)', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');
  assert.equal(bucketForRuns(24), '11+');

  assert.deepEqual(scorePrediction('0-5', 4), { actualBucket: '0-5', points: 10, outcome: 'exact' });
  assert.deepEqual(scorePrediction('0-5', 7), { actualBucket: '6-10', points: 3, outcome: 'adjacent' });
  assert.deepEqual(scorePrediction('0-5', 14), { actualBucket: '11+', points: 0, outcome: 'miss' });
  assert.deepEqual(scorePrediction('6-10', 12), { actualBucket: '11+', points: 3, outcome: 'adjacent' });
  assert.deepEqual(scorePrediction('11+', 18), { actualBucket: '11+', points: 10, outcome: 'exact' });
});

test('buildInningsScoreboard excludes wides/no-balls from legal balls and balls faced on wides', () => {
  const sampleBalls: BallRecord[] = [
    {
      id: 1, matchId: 't', edition: 1, seq: 1, innings: 1, over: 1, ballInOver: 1,
      legalBall: true, battingTeam: 'IND', bowlingTeam: 'AUS', batter: 'A', nonStriker: 'B', bowler: 'X',
      runsBatter: 4, extras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null, dismissedBatter: null,
      commentary: null, createdAt: '',
    },
    {
      id: 2, matchId: 't', edition: 1, seq: 2, innings: 1, over: 1, ballInOver: 2,
      legalBall: false, battingTeam: 'IND', bowlingTeam: 'AUS', batter: 'A', nonStriker: 'B', bowler: 'X',
      runsBatter: 0, extras: 1, extraType: 'WD', totalRuns: 1, isWicket: false, wicketType: null, dismissedBatter: null,
      commentary: null, createdAt: '',
    },
    {
      id: 3, matchId: 't', edition: 1, seq: 3, innings: 1, over: 1, ballInOver: 2,
      legalBall: false, battingTeam: 'IND', bowlingTeam: 'AUS', batter: 'A', nonStriker: 'B', bowler: 'X',
      runsBatter: 6, extras: 1, extraType: 'NB', totalRuns: 7, isWicket: false, wicketType: null, dismissedBatter: null,
      commentary: null, createdAt: '',
    },
    {
      id: 4, matchId: 't', edition: 1, seq: 4, innings: 1, over: 1, ballInOver: 2,
      legalBall: true, battingTeam: 'IND', bowlingTeam: 'AUS', batter: 'A', nonStriker: 'B', bowler: 'X',
      runsBatter: 0, extras: 0, extraType: null, totalRuns: 0, isWicket: true, wicketType: 'bowled', dismissedBatter: 'A',
      commentary: null, createdAt: '',
    },
  ];
  const board = buildInningsScoreboard(1, 'India', 'IND', 'Australia', 'AUS', sampleBalls);
  assert.equal(board.runs, 12);
  assert.equal(board.wickets, 1);
  assert.equal(board.legalBalls, 2);
  assert.equal(board.overs, '0.2');
  assert.equal(board.extras.wides, 1);
  assert.equal(board.extras.noBalls, 1);
  const batterA = board.batters.find((b) => b.name === 'A')!;
  assert.equal(batterA.runs, 10);
  assert.equal(batterA.balls, 3); // 4 + NB+6 + W (wide excluded)
  assert.equal(batterA.isOut, true);
  assert.equal(board.bowlers[0].wickets, 1);
});

test('password hashing and HMAC bearer token signing/verification', () => {
  const hash = hashPassword('cricket123');
  assert.equal(verifyPassword('cricket123', hash), true);
  assert.equal(verifyPassword('wrongpass', hash), false);

  const token = signToken({
    id: 'u1',
    email: 'fan@example.com',
    name: 'Test Fan',
    role: 'fan',
    createdAt: new Date().toISOString(),
  });
  const payload = verifyToken(token);
  assert.ok(payload);
  assert.equal(payload.sub, 'u1');
  assert.equal(payload.role, 'fan');
  assert.equal(verifyToken(`${token}x`), null);
});

test('sliding window rate limiter enforces 5 messages per 10 seconds', () => {
  const limiter = new SlidingWindowRateLimiter(5, 10_000);
  const base = 1_000_000;
  for (let i = 0; i < 5; i++) {
    assert.equal(limiter.check('user:demo', base + i * 500).allowed, true);
  }
  const blocked = limiter.check('user:demo', base + 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);
  assert.equal(limiter.check('user:demo', base + 10_100).allowed, true);
});

test('moderation deterministic abuse check & AI numeric grounding verifier', () => {
  assert.equal(checkDeterministicAbuse('What a magnificent cover drive!').allowed, true);
  assert.equal(checkDeterministicAbuse('You are trash and an idiot').allowed, false);

  const ctx = JSON.stringify({ topScorer: { name: 'Virat Kohli', runs: 32, balls: 14, sr: 228.6 } });
  assert.equal(verifyNumbersGrounded('Virat Kohli leads with 32 runs off 14 balls.', ctx).grounded, true);
  assert.equal(verifyNumbersGrounded('Virat Kohli scored 89 runs in this match.', ctx).grounded, false);
});
