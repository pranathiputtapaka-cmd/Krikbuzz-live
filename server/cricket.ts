import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  FallOfWicket,
  InningsScoreboard,
  MatchRecord,
  MatchScoreboard,
  OverSummary,
  Partnership,
  PredictionBucket,
} from './types.ts';

export const PREDICTION_BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

/**
 * Formats legal ball count into standard cricket overs notation (e.g., 14 -> "2.2").
 * Wides and no-balls are excluded from legalBalls.
 */
export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrent = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrent}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) return 0;
  return Number(((runs * 100) / ballsFaced).toFixed(1));
}

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predicted: PredictionBucket, actualRuns: number): {
  actualBucket: PredictionBucket;
  points: number;
  outcome: 'exact' | 'adjacent' | 'miss';
} {
  const actualBucket = bucketForRuns(actualRuns);
  const pIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const aIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const diff = Math.abs(pIdx - aIdx);
  if (diff === 0) return { actualBucket, points: 10, outcome: 'exact' };
  if (diff === 1) return { actualBucket, points: 3, outcome: 'adjacent' };
  return { actualBucket, points: 0, outcome: 'miss' };
}

export function isValidBucket(value: unknown): value is PredictionBucket {
  return value === '0-5' || value === '6-10' || value === '11+';
}

export function formatBallChipLabel(ball: Pick<BallRecord, 'isWicket' | 'extraType' | 'runsBatter' | 'extras' | 'totalRuns'>): string {
  if (ball.isWicket) {
    if (ball.totalRuns > 0 && ball.extraType === 'NB') return `NB+W`;
    return 'W';
  }
  if (ball.extraType === 'WD') {
    return ball.extras > 1 ? `WD+${ball.extras - 1}` : 'WD';
  }
  if (ball.extraType === 'NB') {
    return ball.runsBatter > 0 ? `NB+${ball.runsBatter}` : 'NB';
  }
  if (ball.extraType === 'B') return `B${ball.extras}`;
  if (ball.extraType === 'LB') return `LB${ball.extras}`;
  return String(ball.runsBatter);
}

export function buildInningsScoreboard(
  innings: 1 | 2,
  battingTeamName: string,
  battingShort: string,
  bowlingTeamName: string,
  bowlingShort: string,
  balls: BallRecord[],
): InningsScoreboard {
  const innBalls = balls.filter((b) => b.innings === innings);
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };

  const batterMap = new Map<string, BatterStats>();
  const batterOrder: string[] = [];
  const ensureBatter = (name: string): BatterStats => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: 'not out',
        isOnStrike: false,
        isBatting: false,
      };
      batterMap.set(name, entry);
      batterOrder.push(name);
    }
    return entry;
  };

  const bowlerMap = new Map<string, BowlerStats>();
  const bowlerOrder: string[] = [];
  const ensureBowler = (name: string): BowlerStats => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = {
        name,
        legalBalls: 0,
        overs: '0.0',
        maidens: 0,
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: 0,
        isCurrent: false,
      };
      bowlerMap.set(name, entry);
      bowlerOrder.push(name);
    }
    return entry;
  };

  const fallOfWickets: FallOfWicket[] = [];
  const overMap = new Map<number, OverSummary>();
  const overBowlerRuns = new Map<number, { bowler: string; runs: number; legal: number }>();
  const partnerships: Partnership[] = [];
  let activePartnership: Partnership | null = null;

  let lastBall: BallRecord | null = null;

  for (const ball of innBalls) {
    lastBall = ball;
    totalRuns += ball.totalRuns;
    extras.total += ball.extras;
    if (ball.extraType === 'WD') extras.wides += ball.extras;
    if (ball.extraType === 'NB') extras.noBalls += ball.extras;
    if (ball.extraType === 'B') extras.byes += ball.extras;
    if (ball.extraType === 'LB') extras.legByes += ball.extras;

    if (ball.legalBall) legalBalls += 1;

    const batter = ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);
    batter.runs += ball.runsBatter;
    // Wides do NOT count as a ball faced by the batter; no-balls DO count as faced (standard T20 scoring).
    if (ball.extraType !== 'WD') {
      batter.balls += 1;
    }
    if (ball.runsBatter === 4) batter.fours += 1;
    if (ball.runsBatter === 6) batter.sixes += 1;
    batter.strikeRate = calculateStrikeRate(batter.runs, batter.balls);

    const bowler = ensureBowler(ball.bowler);
    if (ball.legalBall) bowler.legalBalls += 1;
    // Byes & leg-byes are NOT charged to the bowler.
    const runsChargedToBowler =
      ball.extraType === 'B' || ball.extraType === 'LB' ? 0 : ball.totalRuns;
    bowler.runs += runsChargedToBowler;
    if (ball.extraType === 'WD') bowler.wides += 1;
    if (ball.extraType === 'NB') bowler.noBalls += 1;
    bowler.overs = formatOvers(bowler.legalBalls);
    bowler.economy = calculateRunRate(bowler.runs, bowler.legalBalls);

    // Partnership tracking
    if (!activePartnership) {
      activePartnership = {
        batterA: ball.batter,
        batterB: ball.nonStriker,
        runs: 0,
        balls: 0,
        wicketNumber: wickets + 1,
      };
      partnerships.push(activePartnership);
    }
    activePartnership.runs += ball.totalRuns;
    if (ball.legalBall) activePartnership.balls += 1;

    // Over summaries
    let ov = overMap.get(ball.over);
    if (!ov) {
      ov = {
        innings,
        over: ball.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        balls: [],
        complete: false,
        bucket: '0-5',
      };
      overMap.set(ball.over, ov);
    }
    ov.runs += ball.totalRuns;
    if (ball.isWicket) ov.wickets += 1;
    if (ball.legalBall) ov.legalBalls += 1;
    ov.complete = ov.legalBalls >= 6;
    ov.bucket = bucketForRuns(ov.runs);
    ov.balls.push({
      seq: ball.seq,
      label: formatBallChipLabel(ball),
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      extraType: ball.extraType,
      runsBatter: ball.runsBatter,
    });

    const ob = overBowlerRuns.get(ball.over) ?? { bowler: ball.bowler, runs: 0, legal: 0 };
    ob.runs += runsChargedToBowler;
    if (ball.legalBall) ob.legal += 1;
    overBowlerRuns.set(ball.over, ob);

    if (ball.isWicket) {
      wickets += 1;
      const dismissedName = ball.dismissedBatter || ball.batter;
      const dismissedBatter = ensureBatter(dismissedName);
      dismissedBatter.isOut = true;
      const wType = ball.wicketType || 'out';
      if (wType !== 'run out') {
        bowler.wickets += 1;
      }
      dismissedBatter.dismissal =
        wType === 'run out'
          ? 'run out'
          : wType === 'bowled'
            ? `b ${ball.bowler}`
            : wType === 'lbw'
              ? `lbw b ${ball.bowler}`
              : wType === 'stumped'
                ? `st b ${ball.bowler}`
                : `c & b ${ball.bowler}`;
      fallOfWickets.push({
        wicketNumber: wickets,
        score: totalRuns,
        overs: formatOvers(legalBalls),
        batter: dismissedName,
        dismissal: dismissedBatter.dismissal,
      });
      activePartnership = null;
    }
  }

  for (const ob of overBowlerRuns.values()) {
    if (ob.legal >= 6 && ob.runs === 0) {
      const b = bowlerMap.get(ob.bowler);
      if (b) b.maidens += 1;
    }
  }

  if (lastBall) {
    const b1 = batterMap.get(lastBall.batter);
    const b2 = batterMap.get(lastBall.nonStriker);
    if (b1 && !b1.isOut) {
      b1.isBatting = true;
      b1.isOnStrike = true;
    }
    if (b2 && !b2.isOut) {
      b2.isBatting = true;
    }
    const cb = bowlerMap.get(lastBall.bowler);
    if (cb) cb.isCurrent = true;
  }

  const overSummaries = Array.from(overMap.values()).sort((a, b) => a.over - b.over);

  return {
    innings,
    battingTeam: battingTeamName,
    battingShort,
    bowlingTeam: bowlingTeamName,
    bowlingShort,
    runs: totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
    extras,
    batters: batterOrder.map((n) => batterMap.get(n)!),
    bowlers: bowlerOrder.map((n) => bowlerMap.get(n)!),
    fallOfWickets,
    partnerships,
    overSummaries,
  };
}

export function getInningsTeams(match: MatchRecord, innings: 1 | 2) {
  const firstBattingIsA =
    (match.tossWinner === match.teamA.name && match.tossDecision === 'bat') ||
    (match.tossWinner === match.teamB.name && match.tossDecision === 'bowl');
  const first = firstBattingIsA ? match.teamA : match.teamB;
  const second = firstBattingIsA ? match.teamB : match.teamA;
  return innings === 1
    ? { batting: first, bowling: second }
    : { batting: second, bowling: first };
}

export function buildMatchScoreboard(match: MatchRecord, balls: BallRecord[]): MatchScoreboard {
  const t1 = getInningsTeams(match, 1);
  const t2 = getInningsTeams(match, 2);

  const innings1 = buildInningsScoreboard(
    1,
    t1.batting.name,
    t1.batting.shortName,
    t1.bowling.name,
    t1.bowling.shortName,
    balls,
  );
  const innings2 = buildInningsScoreboard(
    2,
    t2.batting.name,
    t2.batting.shortName,
    t2.bowling.name,
    t2.bowling.shortName,
    balls,
  );

  const activeInnings = match.currentInnings === 1 ? innings1 : innings2;
  const target =
    match.target ?? (match.currentInnings === 2 || innings2.legalBalls > 0 ? innings1.runs + 1 : null);
  const maxBalls = match.oversLimit * 6;
  const ballsRemaining =
    match.currentInnings === 2 ? Math.max(0, maxBalls - innings2.legalBalls) : null;
  const runsNeeded =
    match.currentInnings === 2 && target !== null ? Math.max(0, target - innings2.runs) : null;
  const requiredRunRate =
    match.currentInnings === 2 && runsNeeded !== null && ballsRemaining !== null && ballsRemaining > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : null;

  // Over progression: 1-indexed over currently underway or last completed
  const activeInnBalls = balls.filter((b) => b.innings === match.currentInnings);
  const lastActiveBall = activeInnBalls[activeInnBalls.length - 1] ?? null;
  const lastOverSummary = activeInnings.overSummaries[activeInnings.overSummaries.length - 1] ?? null;

  let currentOverNumber = 0;
  let nextOpenPredictionOver = 1;
  if (lastActiveBall && lastOverSummary) {
    currentOverNumber = lastOverSummary.over;
    nextOpenPredictionOver = lastOverSummary.over + 1;
  }

  const activeBatters = activeInnings.batters.filter((b) => b.isBatting).slice(0, 2);
  const activeBowler = activeInnings.bowlers.find((b) => b.isCurrent) ?? null;

  const recentFormLabel =
    match.status === 'completed' && match.result
      ? match.result
      : match.status === 'innings_break'
        ? `Innings break · Target ${target ?? innings1.runs + 1}`
        : match.currentInnings === 2 && runsNeeded !== null && ballsRemaining !== null
          ? `${innings2.battingShort} need ${runsNeeded} off ${ballsRemaining} balls`
          : `${innings1.battingShort} batting first · ${match.oversLimit} ov`;

  const lastSeq = balls.length > 0 ? balls[balls.length - 1].seq : 0;

  return {
    matchId: match.id,
    edition: match.edition,
    status: match.status,
    currentInnings: match.currentInnings,
    oversLimit: match.oversLimit,
    innings1,
    innings2,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    currentOverNumber,
    nextOpenPredictionOver,
    currentOverBalls: lastOverSummary ? lastOverSummary.balls : [],
    activeBatters,
    activeBowler,
    lastSeq,
    result: match.result,
    recentFormLabel,
  };
}

/**
 * Produces a strictly grounded, compact factual JSON snapshot for the Ask the Match LLM.
 * Every single stat is derived from persisted database balls.
 */
export function buildGroundedMatchContext(
  match: MatchRecord,
  scoreboard: MatchScoreboard,
  balls: BallRecord[],
) {
  const allBatters = [
    ...scoreboard.innings1.batters.map((b) => ({ team: scoreboard.innings1.battingTeam, innings: 1, ...b })),
    ...scoreboard.innings2.batters.map((b) => ({ team: scoreboard.innings2.battingTeam, innings: 2, ...b })),
  ];
  const allBowlers = [
    ...scoreboard.innings1.bowlers.map((b) => ({ team: scoreboard.innings1.bowlingTeam, innings: 1, ...b })),
    ...scoreboard.innings2.bowlers.map((b) => ({ team: scoreboard.innings2.bowlingTeam, innings: 2, ...b })),
  ];

  const topScorer = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
  const topWicketTaker =
    [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;

  const recentBalls = balls.slice(-10).map((b) => ({
    seq: b.seq,
    innings: b.innings,
    over: `${b.over - 1}.${b.ballInOver}`,
    batter: b.batter,
    bowler: b.bowler,
    outcome: formatBallChipLabel(b),
    runs: b.totalRuns,
    isWicket: b.isWicket,
    wicketType: b.wicketType,
  }));

  return {
    match: {
      id: match.id,
      title: match.title,
      series: match.series,
      venue: match.venue,
      format: match.format,
      oversLimit: match.oversLimit,
      toss: `${match.tossWinner} won the toss and elected to ${match.tossDecision}`,
      status: match.status,
      currentInnings: match.currentInnings,
      target: scoreboard.target,
      runsNeeded: scoreboard.runsNeeded,
      ballsRemaining: scoreboard.ballsRemaining,
      requiredRunRate: scoreboard.requiredRunRate,
      result: match.result,
    },
    innings1: {
      team: scoreboard.innings1.battingTeam,
      score: `${scoreboard.innings1.runs}/${scoreboard.innings1.wickets}`,
      runs: scoreboard.innings1.runs,
      wickets: scoreboard.innings1.wickets,
      overs: scoreboard.innings1.overs,
      runRate: scoreboard.innings1.runRate,
      extras: scoreboard.innings1.extras,
      batters: scoreboard.innings1.batters.map((b) => ({
        name: b.name,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        strikeRate: b.strikeRate,
        dismissal: b.dismissal,
      })),
      bowlers: scoreboard.innings1.bowlers.map((b) => ({
        name: b.name,
        overs: b.overs,
        runs: b.runs,
        wickets: b.wickets,
        economy: b.economy,
      })),
      oversBreakdown: scoreboard.innings1.overSummaries.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        bucket: o.bucket,
      })),
    },
    innings2: {
      team: scoreboard.innings2.battingTeam,
      score: `${scoreboard.innings2.runs}/${scoreboard.innings2.wickets}`,
      runs: scoreboard.innings2.runs,
      wickets: scoreboard.innings2.wickets,
      overs: scoreboard.innings2.overs,
      runRate: scoreboard.innings2.runRate,
      extras: scoreboard.innings2.extras,
      batters: scoreboard.innings2.batters.map((b) => ({
        name: b.name,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        strikeRate: b.strikeRate,
        dismissal: b.dismissal,
      })),
      bowlers: scoreboard.innings2.bowlers.map((b) => ({
        name: b.name,
        overs: b.overs,
        runs: b.runs,
        wickets: b.wickets,
        economy: b.economy,
      })),
      oversBreakdown: scoreboard.innings2.overSummaries.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
        bucket: o.bucket,
      })),
    },
    leaders: {
      topScorer: topScorer
        ? {
            name: topScorer.name,
            team: topScorer.team,
            runs: topScorer.runs,
            balls: topScorer.balls,
            fours: topScorer.fours,
            sixes: topScorer.sixes,
            strikeRate: topScorer.strikeRate,
          }
        : null,
      topWicketTaker:
        topWicketTaker && topWicketTaker.wickets > 0
          ? {
              name: topWicketTaker.name,
              team: topWicketTaker.team,
              wickets: topWicketTaker.wickets,
              runs: topWicketTaker.runs,
              overs: topWicketTaker.overs,
              economy: topWicketTaker.economy,
            }
          : null,
    },
    totalBallsRecorded: balls.length,
    totalSixes: balls.filter((b) => b.runsBatter === 6).length,
    totalFours: balls.filter((b) => b.runsBatter === 4).length,
    recentBalls,
  };
}
