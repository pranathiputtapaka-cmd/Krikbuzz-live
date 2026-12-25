import { GoogleGenAI } from '@google/genai';
import { buildGroundedMatchContext } from './cricket.ts';
import type { BallRecord, InningsScoreboard, MatchRecord, MatchScoreboard } from './types.ts';

const MODEL = 'gemini-helium';

function getClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

/**
 * Deterministic fast-path abuse filter catching slurs, threats, and explicit harassment
 * immediately (also guarantees consistent HTTP 422 enforcement in tests).
 */
const ABUSIVE_PATTERNS: Array<{ pattern: RegExp; category: string }> = [
  { pattern: /\b(kill yourself|kys|go die|i will kill|murder you|bomb threat)\b/i, category: 'threat' },
  { pattern: /\b(fuck(?:ing|er|ed|s)?|motherfucker|bitch(?:es)?|asshole|bastard|dickhead|cunt|slut|whore)\b/i, category: 'profanity' },
  { pattern: /\b(nigger|faggot|retard(?:ed)?|chink|kike|spic)\b/i, category: 'hate_speech' },
  { pattern: /\b(you(?:'re| are) (?:trash|garbage|stupid|idiot|pathetic|worthless|a loser)|shut up idiot)\b/i, category: 'harassment' },
];

export function checkDeterministicAbuse(text: string): { allowed: boolean; category?: string; reason?: string } {
  const normalized = text.trim();
  for (const rule of ABUSIVE_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      return {
        allowed: false,
        category: rule.category,
        reason: `Message blocked by moderation (${rule.category.replace('_', ' ')}). Keep chat respectful.`,
      };
    }
  }
  return { allowed: true };
}

/**
 * Deterministic one-line commentary fallback used ONLY when the server has no GEMINI_API_KEY
 * configured or if an async commentary call fails transiently (never blocks the live ball feed).
 */
export function buildDataOnlyBallLine(ball: BallRecord, scoreAfter: string): string {
  const overLabel = `${ball.over - 1}.${ball.ballInOver}`;
  if (ball.isWicket) {
    return `${overLabel} WICKET! ${ball.dismissedBatter || ball.batter} is out (${ball.wicketType || 'out'}) off ${ball.bowler}. ${ball.battingTeam} ${scoreAfter}.`;
  }
  if (ball.extraType === 'WD') {
    return `${overLabel} Wide from ${ball.bowler} (+${ball.extras}). ${ball.battingTeam} ${scoreAfter}.`;
  }
  if (ball.extraType === 'NB') {
    return `${overLabel} No-ball by ${ball.bowler}, ${ball.totalRuns} total runs added. ${ball.battingTeam} ${scoreAfter}.`;
  }
  if (ball.runsBatter === 6) {
    return `${overLabel} SIX! ${ball.batter} clears the rope off ${ball.bowler}. ${ball.battingTeam} ${scoreAfter}.`;
  }
  if (ball.runsBatter === 4) {
    return `${overLabel} FOUR! ${ball.batter} finds the boundary off ${ball.bowler}. ${ball.battingTeam} ${scoreAfter}.`;
  }
  if (ball.runsBatter === 0) {
    return `${overLabel} Dot ball from ${ball.bowler} to ${ball.batter}. ${ball.battingTeam} ${scoreAfter}.`;
  }
  const unit = ball.runsBatter === 1 ? 'run' : 'runs';
  return `${overLabel} ${ball.batter} takes ${ball.runsBatter} ${unit} off ${ball.bowler}. ${ball.battingTeam} ${scoreAfter}.`;
}

/**
 * M6(a): One crisp line of AI commentary generated strictly from the ball data.
 * Called asynchronously after the ball is already broadcast over WebSocket.
 */
export async function generateBallCommentary(
  ball: BallRecord,
  scoreboard: MatchScoreboard,
): Promise<string> {
  const active = ball.innings === 1 ? scoreboard.innings1 : scoreboard.innings2;
  const scoreAfter = `${active.runs}/${active.wickets} (${active.overs} ov)`;
  const ai = getClient();
  if (!ai) {
    return buildDataOnlyBallLine(ball, scoreAfter);
  }

  const factPayload = {
    overBall: `${ball.over - 1}.${ball.ballInOver}`,
    innings: ball.innings,
    battingTeam: ball.battingTeam,
    bowlingTeam: ball.bowlingTeam,
    batter: ball.batter,
    bowler: ball.bowler,
    runsBatter: ball.runsBatter,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRunsOnBall: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedBatter: ball.dismissedBatter,
    scoreAfter,
    target: scoreboard.target,
    runsNeeded: scoreboard.runsNeeded,
    ballsRemaining: scoreboard.ballsRemaining,
  };

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      system_instruction:
        'You are a crisp T20 cricket commentator. Write exactly ONE vivid sentence (under 22 words) describing this delivery. Use ONLY the facts provided in the JSON. Do NOT invent field placements, bowling speeds, pitch cracks, player records, or crowd details not in the JSON.',
      input: JSON.stringify(factPayload),
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
    });
    const text = interaction.output_text?.trim().replace(/\s+/g, ' ');
    if (text && text.length >= 6 && text.length <= 220) {
      return text;
    }
    return buildDataOnlyBallLine(ball, scoreAfter);
  } catch {
    return buildDataOnlyBallLine(ball, scoreAfter);
  }
}

/**
 * M5: Moderates fan chat messages. Returns allowed:false with reason so API returns HTTP 422.
 */
export async function moderateChatMessage(text: string): Promise<{
  allowed: boolean;
  reason?: string;
  category?: string;
}> {
  const fastCheck = checkDeterministicAbuse(text);
  if (!fastCheck.allowed) return fastCheck;

  const ai = getClient();
  if (!ai) {
    return { allowed: true };
  }

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      system_instruction:
        'You are a real-time sports chat moderator for a cricket match. Allow enthusiastic cricket banter, team cheering, mild disappointment, and emoji. Block abuse, slurs, profanity, harassment, threats, sexual content, doxxing, or spam scams. Return strict JSON.',
      input: `Moderate this fan chat message:\n${JSON.stringify(text)}`,
      generation_config: {
        thinking_level: 'minimal',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            allowed: { type: 'boolean', description: 'true if safe for live sports fan chat' },
            category: { type: 'string', description: 'safe | profanity | harassment | hate_speech | threat | spam' },
            reason: { type: 'string', description: 'Short explanation shown to the user if blocked' },
          },
          required: ['allowed', 'category', 'reason'],
        },
      },
      store: false,
    });

    const raw = interaction.output_text?.trim();
    if (!raw) return { allowed: true };
    const parsed = JSON.parse(raw) as { allowed: boolean; category?: string; reason?: string };
    if (!parsed.allowed) {
      return {
        allowed: false,
        category: parsed.category || 'moderation',
        reason: parsed.reason || 'Message blocked by moderation policy. Please keep chat respectful.',
      };
    }
    return { allowed: true };
  } catch {
    // Do not break legitimate chat on transient AI outage; deterministic abuse filter already ran
    return { allowed: true };
  }
}

/**
 * Deterministic numeric grounding check: extracts standalone numbers from the answer
 * and verifies whether each appears in the authoritative match JSON snapshot.
 */
export function verifyNumbersGrounded(answer: string, contextJson: string): {
  grounded: boolean;
  ungroundedNumbers: string[];
} {
  // Ignore common structural phrasing numbers if needed (e.g. "2" in "2nd innings" already in JSON)
  const matches = answer.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  const contextTokens = new Set<string>(contextJson.match(/\b\d+(?:\.\d+)?\b/g) ?? []);
  // Also allow integers 0..6 and formatted overs/derived integers present inside strings
  const ungrounded: string[] = [];
  for (const num of matches) {
    if (contextTokens.has(num)) continue;
    // Allow rounded integer match (e.g. strike rate 150 for 150.0)
    const asFloat = Number(num);
    const hasEquivalent = Array.from(contextTokens).some((t) => Math.abs(Number(t) - asFloat) < 0.05);
    if (!hasEquivalent) {
      ungrounded.push(num);
    }
  }
  return {
    grounded: ungrounded.length === 0,
    ungroundedNumbers: ungrounded,
  };
}

/**
 * M6(b): "Ask the Match" grounded Q&A.
 * Answers strictly from persisted match data, refuses what the data cannot answer,
 * and surfaces source sections so fans can trust every number.
 */
export async function askTheMatch(
  question: string,
  match: MatchRecord,
  scoreboard: MatchScoreboard,
  balls: BallRecord[],
): Promise<{
  answer: string;
  refused: boolean;
  grounded: boolean;
  sources: string[];
  errorCode?: string;
}> {
  const ai = getClient();
  const context = buildGroundedMatchContext(match, scoreboard, balls);
  const contextStr = JSON.stringify(context);

  const sources: string[] = ['Scoreboard & overs'];
  if (context.innings1.batters.length || context.innings2.batters.length) sources.push('Batting card');
  if (context.innings1.bowlers.length || context.innings2.bowlers.length) sources.push('Bowling card');
  if (context.recentBalls.length) sources.push(`Last ${context.recentBalls.length} deliveries`);

  if (!ai) {
    return {
      answer: 'The AI assistant is currently unavailable because no API key is configured on the server.',
      refused: true,
      grounded: false,
      sources: [],
      errorCode: 'GEMINI_KEY_MISSING',
    };
  }

  const systemInstruction = [
    'You are Krikbuzz Live Match Analyst. Answer the fan question ONLY using the authoritative JSON match data provided.',
    'STRICT ANTI-HALLUCINATION RULES:',
    '1. Every statistic, player name, score, over, wicket, strike rate, or economy rate MUST come directly from the JSON.',
    '2. NEVER invent numbers, calculate unverified career stats, or cite external cricket history, weather, pitch reports, player ages, or future predictions.',
    '3. If the question cannot be answered from the provided JSON (for example, career records, other matches, weather, who will win, or players not in this match), politely refuse and state what live match stats you can answer instead.',
    '4. Set refused=true whenever refusing. Keep answers concise (1-3 crisp sentences).',
  ].join('\n');

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      system_instruction: systemInstruction,
      input: `Authoritative match data JSON:\n${contextStr}\n\nFan question: ${question}`,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            answer: { type: 'string', description: 'Concise factual answer or polite refusal' },
            refused: { type: 'boolean', description: 'true if data cannot answer the question' },
          },
          required: ['answer', 'refused'],
        },
      },
      store: false,
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      throw new Error('Empty model response');
    }
    const parsed = JSON.parse(raw) as { answer: string; refused: boolean };

    if (!parsed.refused) {
      const check = verifyNumbersGrounded(parsed.answer, contextStr);
      if (!check.grounded) {
        return {
          answer: `I couldn't verify every number (${check.ungroundedNumbers.join(', ')}) against the live scorecard, so I won't guess. Ask about current scores, top scorer, wickets, run rate, or the last over.`,
          refused: true,
          grounded: true,
          sources,
        };
      }
    }

    return {
      answer: parsed.answer,
      refused: Boolean(parsed.refused),
      grounded: true,
      sources: parsed.refused ? [] : sources,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to reach AI service';
    throw new Error(`Ask the Match service error: ${message}`);
  }
}

/**
 * G2: Generates an AI innings summary with exactly 3 grounded highlights when an innings concludes.
 */
export async function generateInningsSummary(
  match: MatchRecord,
  inningsBoard: InningsScoreboard,
): Promise<{ summary: string; highlights: string[] }> {
  const scoreLine = `${inningsBoard.runs}/${inningsBoard.wickets} (${inningsBoard.overs} ov)`;
  const topBatter = [...inningsBoard.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topBowler = [...inningsBoard.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const biggestOver = [...inningsBoard.overSummaries].sort((a, b) => b.runs - a.runs)[0];

  const fallbackHighlights = [
    topBatter
      ? `${topBatter.name} top-scored with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours} fours, ${topBatter.sixes} sixes).`
      : `${inningsBoard.battingTeam} posted ${scoreLine} at a run rate of ${inningsBoard.runRate}.`,
    topBowler && topBowler.wickets > 0
      ? `${topBowler.name} led the attack with ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs.`
      : `Disciplined bowling kept extras to ${inningsBoard.extras.total} across the innings.`,
    biggestOver
      ? `Over ${biggestOver.over} produced ${biggestOver.runs} runs — the highest-scoring over of the innings.`
      : `${inningsBoard.battingTeam} finished at ${inningsBoard.runRate} runs per over.`,
  ];

  const fallbackSummary = `${inningsBoard.battingTeam} finished innings ${inningsBoard.innings} at ${scoreLine} (run rate ${inningsBoard.runRate}).`;

  const ai = getClient();
  if (!ai) {
    return { summary: fallbackSummary, highlights: fallbackHighlights };
  }

  const factData = {
    matchTitle: match.title,
    innings: inningsBoard.innings,
    battingTeam: inningsBoard.battingTeam,
    bowlingTeam: inningsBoard.bowlingTeam,
    scoreLine,
    runRate: inningsBoard.runRate,
    extras: inningsBoard.extras,
    batters: inningsBoard.batters.slice(0, 6),
    bowlers: inningsBoard.bowlers.slice(0, 5),
    overs: inningsBoard.overSummaries.map((o) => ({ over: o.over, runs: o.runs, wickets: o.wickets })),
  };

  try {
    const interaction = await ai.interactions.create({
      model: MODEL,
      system_instruction:
        'Summarize this completed cricket innings with one concise overview sentence and exactly 3 factual bullet highlights. Use ONLY numbers and player names present in the JSON.',
      input: JSON.stringify(factData),
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            highlights: {
              type: 'array',
              items: { type: 'string' },
              minItems: 3,
              maxItems: 3,
            },
          },
          required: ['summary', 'highlights'],
        },
      },
      store: false,
    });
    const raw = interaction.output_text?.trim();
    if (!raw) return { summary: fallbackSummary, highlights: fallbackHighlights };
    const parsed = JSON.parse(raw) as { summary: string; highlights: string[] };
    if (Array.isArray(parsed.highlights) && parsed.highlights.length === 3 && parsed.summary) {
      return parsed;
    }
    return { summary: fallbackSummary, highlights: fallbackHighlights };
  } catch {
    return { summary: fallbackSummary, highlights: fallbackHighlights };
  }
}
