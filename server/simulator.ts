import { buildDataOnlyBallLine, generateBallCommentary, generateInningsSummary } from './ai.ts';
import { buildMatchScoreboard, getInningsTeams } from './cricket.ts';
import {
  getCurrentEditionBalls,
  getLeaderboard,
  getMatch,
  insertBallTx,
  saveInningsSummary,
  scorePredictionsForOver,
  updateBallCommentary,
  updateMatchState,
} from './db.ts';
import { pubsub } from './pubsub.ts';
import type { BallRecord, ExtraType, MatchRecord } from './types.ts';

export interface CustomDeliveryInput {
  runsBatter?: number;
  extraType?: ExtraType;
  extras?: number;
  isWicket?: boolean;
  wicketType?: string;
}

interface NextBallContext {
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  battingTeamName: string;
  bowlingTeamName: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  legalBallsSoFar: number;
  wicketsSoFar: number;
}

function resolveNextBallContext(match: MatchRecord, editionBalls: BallRecord[]): NextBallContext {
  const innings = match.currentInnings;
  const { batting, bowling } = getInningsTeams(match, innings);
  const innBalls = editionBalls.filter((b) => b.innings === innings);

  const legalBallsSoFar = innBalls.filter((b) => b.legalBall).length;
  const over = Math.floor(legalBallsSoFar / 6) + 1;
  const ballInOver = (legalBallsSoFar % 6) + 1;

  const wicketsSoFar = innBalls.filter((b) => b.isWicket).length;
  const dismissed = new Set(
    innBalls.filter((b) => b.isWicket).map((b) => b.dismissedBatter || b.batter),
  );

  let striker = batting.players[0];
  let nonStriker = batting.players[1];

  if (innBalls.length > 0) {
    const last = innBalls[innBalls.length - 1];
    striker = last.batter;
    nonStriker = last.nonStriker;

    // Replace dismissed batter with next available player
    if (last.isWicket) {
      const nextPlayer = batting.players.find(
        (p) => !dismissed.has(p) && p !== striker && p !== nonStriker,
      );
      if (nextPlayer) {
        if ((last.dismissedBatter || last.batter) === striker) {
          striker = nextPlayer;
        } else {
          nonStriker = nextPlayer;
        }
      }
    } else if (last.extraType === null || last.extraType === 'NB' || last.extraType === 'B' || last.extraType === 'LB') {
      const ran = last.extraType === 'B' || last.extraType === 'LB' ? last.extras : last.runsBatter;
      if (ran % 2 === 1) {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }

    // Strike rotates at the end of a completed over
    if (last.legalBall && last.ballInOver === 6) {
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  // Rotate bowlers over-by-over without repeating consecutive overs
  const bowlerIndex = (over - 1) % bowling.bowlers.length;
  const bowler = bowling.bowlers[bowlerIndex];

  return {
    innings,
    over,
    ballInOver,
    battingTeamName: batting.name,
    bowlingTeamName: bowling.name,
    striker,
    nonStriker,
    bowler,
    legalBallsSoFar,
    wicketsSoFar,
  };
}

function pickRandomOutcome(context: NextBallContext): {
  runsBatter: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
} {
  // Slightly more aggressive scoring in death overs and chases
  const r = Math.random();
  if (r < 0.065) {
    const types = ['caught', 'bowled', 'lbw', 'caught', 'run out'];
    return {
      runsBatter: 0,
      extras: 0,
      extraType: null,
      isWicket: true,
      wicketType: types[Math.floor(Math.random() * types.length)],
    };
  }
  if (r < 0.11) {
    return { runsBatter: 0, extras: 1, extraType: 'WD', isWicket: false, wicketType: null };
  }
  if (r < 0.13) {
    const nbRuns = Math.random() < 0.45 ? 4 : Math.random() < 0.65 ? 1 : 0;
    return { runsBatter: nbRuns, extras: 1, extraType: 'NB', isWicket: false, wicketType: null };
  }
  if (r < 0.155) {
    return { runsBatter: 0, extras: 1, extraType: 'LB', isWicket: false, wicketType: null };
  }
  if (r < 0.34) return { runsBatter: 0, extras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.63) return { runsBatter: 1, extras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.74) return { runsBatter: 2, extras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.76) return { runsBatter: 3, extras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.90) return { runsBatter: 4, extras: 0, extraType: null, isWicket: false, wicketType: null };
  return { runsBatter: 6, extras: 0, extraType: null, isWicket: false, wicketType: null };
}

export class BallSimulator {
  private timer: NodeJS.Timeout | null = null;
  private paused = false;
  private intervalMs = 2800; // < 3 seconds per requirement
  private breakUntil = 0;
  private inFlight = false;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.paused || this.inFlight) return;
      if (Date.now() < this.breakUntil) return;
      this.tickDemo().catch((err) => {
        console.error('[simulator] tick error:', err);
      });
    }, this.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  getIntervalMs(): number {
    return this.intervalMs;
  }

  setIntervalMs(ms: number): void {
    const clamped = Math.max(800, Math.min(10000, Math.floor(ms)));
    this.intervalMs = clamped;
    if (this.timer) {
      this.stop();
      this.start();
    }
  }

  private async tickDemo(): Promise<void> {
    this.inFlight = true;
    try {
      const demo = getMatch('demo');
      if (!demo) return;

      if (demo.status === 'innings_break') {
        updateMatchState('demo', { status: 'live', currentInnings: 2 });
        const refreshed = getMatch('demo')!;
        const balls = getCurrentEditionBalls('demo', refreshed.edition);
        const sb = buildMatchScoreboard(refreshed, balls);
        pubsub.publish({
          type: 'match_status',
          matchId: 'demo',
          status: 'live',
          currentInnings: 2,
          scoreboard: sb,
        });
        return;
      }

      if (demo.status === 'completed') {
        this.resetMatchLoop('demo');
        return;
      }

      await this.bowlDelivery('demo');
    } finally {
      this.inFlight = false;
    }
  }

  /**
   * Starts a fresh looping edition of a match while keeping ball `seq` strictly increasing forever.
   */
  resetMatchLoop(matchId: string): MatchRecord {
    const current = getMatch(matchId);
    if (!current) throw new Error(`Match not found: ${matchId}`);
    const updated = updateMatchState(matchId, {
      status: 'live',
      currentInnings: 1,
      target: null,
      result: null,
      edition: current.edition + 1,
    });
    const sb = buildMatchScoreboard(updated, []);
    pubsub.publish({
      type: 'score_reset',
      matchId,
      match: updated,
      scoreboard: sb,
    });
    return updated;
  }

  /**
   * Persists a single ball, immediately broadcasts it over WebSocket (sub-50ms),
   * scores predictions if the over ended, triggers innings break / summary (G2),
   * and generates AI one-line commentary asynchronously (never blocking the live feed!).
   */
  async bowlDelivery(matchId: string, custom?: CustomDeliveryInput): Promise<BallRecord> {
    let match = getMatch(matchId);
    if (!match) throw new Error(`Match not found: ${matchId}`);

    if (match.status === 'innings_break') {
      match = updateMatchState(matchId, { status: 'live', currentInnings: 2 });
    } else if (match.status === 'completed') {
      match = this.resetMatchLoop(matchId);
    }

    const editionBalls = getCurrentEditionBalls(matchId, match.edition);
    const ctx = resolveNextBallContext(match, editionBalls);

    const outcome = custom
      ? {
          runsBatter: Math.max(0, Math.min(6, Number(custom.runsBatter ?? 0))),
          extraType: (custom.extraType ?? null) as ExtraType,
          extras:
            custom.extras !== undefined
              ? Math.max(0, Math.min(5, Number(custom.extras)))
              : custom.extraType === 'WD' || custom.extraType === 'NB' || custom.extraType === 'LB' || custom.extraType === 'B'
                ? 1
                : 0,
          isWicket: Boolean(custom.isWicket),
          wicketType: custom.isWicket ? custom.wicketType || 'caught' : null,
        }
      : pickRandomOutcome(ctx);

    const legalBall = outcome.extraType !== 'WD' && outcome.extraType !== 'NB';
    const totalRuns = outcome.runsBatter + outcome.extras;

    // 1. Persist monotonically sequenced delivery in SQLite
    const ball = insertBallTx({
      matchId,
      edition: match.edition,
      innings: ctx.innings,
      over: ctx.over,
      ballInOver: ctx.ballInOver,
      legalBall,
      battingTeam: ctx.battingTeamName,
      bowlingTeam: ctx.bowlingTeamName,
      batter: ctx.striker,
      nonStriker: ctx.nonStriker,
      bowler: ctx.bowler,
      runsBatter: outcome.runsBatter,
      extras: outcome.extras,
      extraType: outcome.extraType,
      totalRuns,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      dismissedBatter: outcome.isWicket ? ctx.striker : null,
      commentary: null,
    });

    const updatedEditionBalls = [...editionBalls, ball];
    let sb = buildMatchScoreboard(match, updatedEditionBalls);
    const activeBoard = ctx.innings === 1 ? sb.innings1 : sb.innings2;

    // 2. Check if over completed -> score all predictions for (innings, over)
    let leaderboardUpdate: {
      over: number;
      innings: 1 | 2;
      actualRuns: number;
      actualBucket: string;
      leaderboard: ReturnType<typeof getLeaderboard>;
    } | null = null;

    if (legalBall && ctx.ballInOver === 6) {
      const overObj = activeBoard.overSummaries.find((o) => o.over === ctx.over);
      if (overObj) {
        const { actualBucket } = scorePredictionsForOver(
          matchId,
          match.edition,
          ctx.innings,
          ctx.over,
          overObj.runs,
        );
        leaderboardUpdate = {
          over: ctx.over,
          innings: ctx.innings,
          actualRuns: overObj.runs,
          actualBucket,
          leaderboard: getLeaderboard(matchId),
        };
      }
    }

    // 3. Check innings end / match completion
    const maxBalls = match.oversLimit * 6;
    const isAllOut = activeBoard.wickets >= 10;
    const isOversDone = activeBoard.legalBalls >= maxBalls;
    const targetChased =
      ctx.innings === 2 && match.target !== null && activeBoard.runs >= match.target;

    let endedInningsBoard: typeof activeBoard | null = null;

    if (ctx.innings === 1 && (isAllOut || isOversDone)) {
      const nextTarget = activeBoard.runs + 1;
      match = updateMatchState(matchId, {
        status: 'innings_break',
        target: nextTarget,
      });
      endedInningsBoard = activeBoard;
      if (matchId === 'demo') this.breakUntil = Date.now() + 9000;
    } else if (ctx.innings === 2 && (targetChased || isAllOut || isOversDone)) {
      const target = match.target ?? sb.innings1.runs + 1;
      let result: string;
      if (activeBoard.runs >= target) {
        const wktsLeft = Math.max(1, 10 - activeBoard.wickets);
        result = `${activeBoard.battingTeam} won by ${wktsLeft} ${wktsLeft === 1 ? 'wicket' : 'wickets'}`;
      } else if (activeBoard.runs === sb.innings1.runs) {
        result = 'Match tied';
      } else {
        const margin = sb.innings1.runs - activeBoard.runs;
        result = `${sb.innings1.battingTeam} won by ${margin} ${margin === 1 ? 'run' : 'runs'}`;
      }
      match = updateMatchState(matchId, {
        status: 'completed',
        result,
      });
      endedInningsBoard = activeBoard;
      if (matchId === 'demo') this.breakUntil = Date.now() + 12000;
    }

    sb = buildMatchScoreboard(match, updatedEditionBalls);

    // 4. Broadcast ball IMMEDIATELY (never waits for Gemini LLM!)
    const immediateFallback = buildDataOnlyBallLine(ball, `${activeBoard.runs}/${activeBoard.wickets} (${activeBoard.overs} ov)`);
    pubsub.publish({
      type: 'ball',
      matchId,
      seq: ball.seq,
      ball: { ...ball, commentary: immediateFallback },
      scoreboard: sb,
    });

    if (leaderboardUpdate) {
      pubsub.publish({
        type: 'leaderboard',
        matchId,
        ...leaderboardUpdate,
      });
    }

    // 5. Async non-blocking AI commentary generation
    const snapshotMatch = match;
    const snapshotSb = sb;
    generateBallCommentary(ball, snapshotSb)
      .then((commentary) => {
        updateBallCommentary(matchId, ball.seq, commentary);
        pubsub.publish({
          type: 'commentary',
          matchId,
          seq: ball.seq,
          commentary,
        });
      })
      .catch(() => {
        // Keep immediate data-only line on failure
      });

    // 6. G2: Async AI innings summary with 3 highlights when innings ends
    if (endedInningsBoard) {
      const boardCopy = endedInningsBoard;
      generateInningsSummary(snapshotMatch, boardCopy)
        .then((res) => {
          const saved = saveInningsSummary({
            matchId,
            edition: snapshotMatch.edition,
            innings: boardCopy.innings,
            battingTeam: boardCopy.battingTeam,
            scoreLine: `${boardCopy.runs}/${boardCopy.wickets} (${boardCopy.overs} ov)`,
            summary: res.summary,
            highlights: res.highlights,
          });
          pubsub.publish({
            type: 'innings_summary',
            matchId,
            inningsSummary: saved,
          });
        })
        .catch(() => {
          // Non-fatal
        });
    }

    return { ...ball, commentary: immediateFallback };
  }
}

export const simulator = new BallSimulator();
