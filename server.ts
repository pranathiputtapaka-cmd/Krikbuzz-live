import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import {
  chatRateLimiter,
  optionalAuth,
  requireAdmin,
  requireAuth,
  signToken,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import { askTheMatch, moderateChatMessage } from './server/ai.ts';
import { buildMatchScoreboard, isValidBucket } from './server/cricket.ts';
import {
  countAdmins,
  createPrediction,
  createUser,
  findUserByEmail,
  findUserById,
  getBallsSince,
  getCurrentEditionBalls,
  getInningsSummaries,
  getLeaderboard,
  getMatch,
  getRecentChatMessages,
  getUserPredictions,
  insertChatMessage,
  listMatches,
  seedDatabaseIfEmpty,
} from './server/db.ts';
import { pubsub } from './server/pubsub.ts';
import { simulator } from './server/simulator.ts';
import { MatchWebSocketHub } from './server/wsHub.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function bootstrap() {
  seedDatabaseIfEmpty();
  await pubsub.initRedisIfConfigured();

  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const server = http.createServer(app);
  const wsHub = new MatchWebSocketHub(server);

  // Start always-live demo match simulator (1 ball every 2.8s, looping forever)
  simulator.start();

  // --- Health check (required contract) ---
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      bus: pubsub.getMode(),
      wsClients: wsHub.getConnectedCount(),
    });
  });

  // --- Auth endpoints (required contract) ---
  app.post('/api/auth/signup', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }
    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ error: 'Display name must be between 2 and 60 characters.' });
      return;
    }
    if (findUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    // Public signup always assigns the 'fan' role (never trusts client-supplied role)
    const user = createUser(email, password, name, 'fan');
    const token = signToken(user);
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const stored = findUserByEmail(email);
    if (!stored || !verifyPassword(password, stored.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = {
      id: stored.id,
      email: stored.email,
      name: stored.name,
      role: stored.role,
      createdAt: stored.createdAt,
    };
    const token = signToken(user);
    res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = findUserById(req.user!.id);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user });
  });

  // One-time admin claim route when ADMIN_EMAIL/ADMIN_PASSWORD env vars are not set and no admin exists yet
  app.get('/api/auth/admin-status', (_req, res) => {
    res.json({
      hasAdmin: countAdmins() > 0,
      envConfigured: Boolean(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD),
    });
  });

  app.post('/api/auth/claim-admin', (req, res) => {
    if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
      res.status(403).json({ error: 'Admin account is already configured via environment variables.' });
      return;
    }
    if (countAdmins() > 0) {
      res.status(403).json({ error: 'An admin account has already been claimed.' });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() || 'Match Admin' : 'Match Admin';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Valid email is required.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }
    if (findUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const user = createUser(email, password, name, 'admin');
    const token = signToken(user);
    res.status(201).json({ token, user });
  });

  // --- Matches endpoints (required contract) ---
  app.get('/api/matches', (_req, res) => {
    const matches = listMatches().map((m) => {
      const editionBalls = getCurrentEditionBalls(m.id, m.edition);
      const scoreboard = buildMatchScoreboard(m, editionBalls);
      return {
        ...m,
        scoreboard,
        connectedFans: wsHub.getConnectedCount(m.id),
      };
    });
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const match = getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const editionBalls = getCurrentEditionBalls(match.id, match.edition);
    const scoreboard = buildMatchScoreboard(match, editionBalls);
    const summaries = getInningsSummaries(match.id, match.edition);
    res.json({
      match,
      scoreboard,
      inningsSummaries: summaries,
      connectedFans: wsHub.getConnectedCount(match.id),
      simulator: {
        paused: match.id === 'demo' ? simulator.isPaused() : true,
        intervalMs: simulator.getIntervalMs(),
      },
    });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const sinceRaw = req.query.since;
    const since = sinceRaw !== undefined ? Number.parseInt(String(sinceRaw), 10) : 0;
    if (!Number.isFinite(since) || since < 0) {
      res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer.' });
      return;
    }
    const balls = getBallsSince(match.id, since);
    res.json({ balls, lastSeq: balls.length > 0 ? balls[balls.length - 1].seq : since });
  });

  // --- Predictions & leaderboard (required contract) ---
  app.post('/api/matches/:id/predictions', requireAuth, (req: AuthedRequest, res) => {
    const match = getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    if (match.status === 'completed') {
      res.status(409).json({ error: 'This match is completed. Predictions are closed.' });
      return;
    }

    const inningsRaw = Number(req.body?.innings);
    const overRaw = Number(req.body?.over);
    const bucket = req.body?.bucket;

    if (inningsRaw !== 1 && inningsRaw !== 2) {
      res.status(400).json({ error: 'Innings must be 1 or 2.' });
      return;
    }
    if (!Number.isInteger(overRaw) || overRaw < 1 || overRaw > match.oversLimit) {
      res.status(400).json({ error: `Over must be an integer between 1 and ${match.oversLimit}.` });
      return;
    }
    if (!isValidBucket(bucket)) {
      res.status(400).json({ error: 'Bucket must be one of "0-5", "6-10", or "11+".' });
      return;
    }

    const editionBalls = getCurrentEditionBalls(match.id, match.edition);
    const sb = buildMatchScoreboard(match, editionBalls);

    // Lock check: once an over has started (or innings passed), block predictions
    if (inningsRaw < match.currentInnings) {
      res.status(409).json({ error: `Innings ${inningsRaw} has already finished.` });
      return;
    }
    if (inningsRaw === match.currentInnings) {
      if (match.status === 'innings_break') {
        res.status(409).json({ error: `Innings ${inningsRaw} has ended. Predict for innings 2 instead.` });
        return;
      }
      if (overRaw <= sb.currentOverNumber) {
        res.status(409).json({
          error: `Predictions for over ${overRaw} are locked because it has already started.`,
        });
        return;
      }
    }

    try {
      const prediction = createPrediction({
        matchId: match.id,
        edition: match.edition,
        userId: req.user!.id,
        userName: req.user!.name,
        innings: inningsRaw,
        over: overRaw,
        bucket,
      });
      res.status(201).json({ prediction, leaderboard: getLeaderboard(match.id) });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('UNIQUE constraint')) {
        res.status(409).json({
          error: `You already submitted a prediction for innings ${inningsRaw}, over ${overRaw}.`,
        });
        return;
      }
      res.status(500).json({ error: 'Unable to save prediction.' });
    }
  });

  app.get('/api/matches/:id/predictions/me', requireAuth, (req: AuthedRequest, res) => {
    const match = getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const predictions = getUserPredictions(match.id, match.edition, req.user!.id);
    res.json({ predictions });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    res.json({ leaderboard: getLeaderboard(match.id) });
  });

  // --- Fan chat with rate limiting & AI moderation (required contract) ---
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const limit = Number.parseInt(String(req.query.limit ?? '50'), 10);
    res.json({ messages: getRecentChatMessages(match.id, Number.isFinite(limit) ? limit : 50) });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req: AuthedRequest, res) => {
    const match = getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Message text cannot be empty.' });
      return;
    }
    if (text.length > 280) {
      res.status(400).json({ error: 'Message must be 280 characters or fewer.' });
      return;
    }

    // M5: Rate limit (5 messages per 10 seconds per user)
    const rate = chatRateLimiter.check(`${req.user!.id}:${match.id}`);
    if (!rate.allowed) {
      const retrySec = Math.ceil(rate.retryAfterMs / 1000);
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: `Slow down — limit is 5 messages per 10 seconds. Try again in ${retrySec}s.`,
        retryAfterMs: rate.retryAfterMs,
      });
      return;
    }

    // M5: AI moderation -> HTTP 422 on abusive content
    const moderation = await moderateChatMessage(text);
    if (!moderation.allowed) {
      res.status(422).json({
        error: moderation.reason || 'Message blocked by moderation.',
        code: 'MODERATION_BLOCKED',
        category: moderation.category,
      });
      return;
    }

    const message = insertChatMessage({
      matchId: match.id,
      userId: req.user!.id,
      userName: req.user!.name,
      userRole: req.user!.role,
      text,
    });

    pubsub.publish({
      type: 'chat',
      matchId: match.id,
      message,
    });

    res.status(201).json({ message, remainingQuota: rate.remaining });
  });

  // --- Ask the Match grounded Q&A (required contract) ---
  app.post('/api/matches/:id/ask', optionalAuth, async (req, res) => {
    const match = getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (question.length < 3 || question.length > 300) {
      res.status(400).json({ error: 'Please ask a question between 3 and 300 characters.' });
      return;
    }

    try {
      const editionBalls = getCurrentEditionBalls(match.id, match.edition);
      const scoreboard = buildMatchScoreboard(match, editionBalls);
      const result = await askTheMatch(question, match, scoreboard, editionBalls);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to answer right now.';
      res.status(502).json({ error: msg });
    }
  });

  // --- Admin-only simulate endpoint (required contract) ---
  app.post('/api/matches/:id/simulate', requireAdmin, async (req: AuthedRequest, res) => {
    const match = getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const action = typeof req.body?.action === 'string' ? req.body.action : 'ball';

    if (action === 'pause') {
      simulator.setPaused(true);
      res.json({ status: 'paused', matchId: match.id });
      return;
    }
    if (action === 'resume') {
      simulator.setPaused(false);
      res.json({ status: 'running', matchId: match.id });
      return;
    }
    if (action === 'speed' && typeof req.body?.intervalMs === 'number') {
      simulator.setIntervalMs(req.body.intervalMs);
      res.json({ status: 'updated', intervalMs: simulator.getIntervalMs() });
      return;
    }
    if (action === 'reset') {
      const resetMatch = simulator.resetMatchLoop(match.id);
      res.json({ status: 'reset', match: resetMatch });
      return;
    }

    try {
      const ball = await simulator.bowlDelivery(match.id, {
        runsBatter: req.body?.runsBatter ?? req.body?.runs,
        extraType: req.body?.extraType ?? null,
        extras: req.body?.extras,
        isWicket: req.body?.isWicket,
        wicketType: req.body?.wicketType,
      });
      const latestMatch = getMatch(match.id)!;
      const editionBalls = getCurrentEditionBalls(match.id, latestMatch.edition);
      res.status(201).json({
        ball,
        scoreboard: buildMatchScoreboard(latestMatch, editionBalls),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Simulation failed.';
      res.status(500).json({ error: msg });
    }
  });

  // 404 fallback for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Serve Vite middleware in dev, or built static files in production
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Krikbuzz Live server listening on http://localhost:${PORT}`);
  });

  const shutdown = () => {
    simulator.stop();
    wsHub.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
