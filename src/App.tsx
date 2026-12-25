import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ClipboardList,
  LogOut,
  MessageSquare,
  Mic,
  Radio,
  Trophy,
} from 'lucide-react';
import { AdminControls } from './components/AdminControls';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { ChatPanel } from './components/ChatPanel';
import { OfflineBanner, PWAInstallButton } from './components/InstallBanner';
import { PredictPanel } from './components/PredictPanel';
import { ScoreboardHero, type WsStatus } from './components/ScoreboardHero';
import { ScorecardView } from './components/ScorecardView';
import { api } from './lib/api';
import { loadScorecardSnapshot, saveScorecardSnapshot } from './lib/offlineCache';
import type {
  BallRecord,
  ChatMessage,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchScoreboard,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  User,
} from './types';

type MainTab = 'live' | 'scorecard' | 'predict';
type MobileTab = MainTab | 'chat' | 'ask';

function mergeBallsIdempotent(existing: BallRecord[], incoming: BallRecord[]): BallRecord[] {
  const bySeq = new Map<number, BallRecord>();
  for (const b of existing) bySeq.set(b.seq, b);
  for (const b of incoming) bySeq.set(b.seq, b);
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}

export default function App() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [matchId, setMatchId] = useState<string>('demo');
  const [activeMatch, setActiveMatch] = useState<MatchSummary | null>(null);
  const [scoreboard, setScoreboard] = useState<MatchScoreboard | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [inningsSummaries, setInningsSummaries] = useState<InningsSummaryRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [connectedFans, setConnectedFans] = useState(0);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cachedAt, setCachedAt] = useState<string | null>(null);

  const [desktopTab, setDesktopTab] = useState<MainTab>('live');
  const [mobileTab, setMobileTab] = useState<MobileTab>('live');
  const [wsStatus, setWsStatus] = useState<WsStatus>('reconnecting');
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState(false);
  const [lastWicketFlash, setLastWicketFlash] = useState<string | null>(null);

  // Auth held strictly in React memory (never persisted to localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const lastSeqRef = useRef(0);
  const currentEditionRef = useRef(1);
  const wicketFlashTimerRef = useRef<number | null>(null);
  const wicketAlertsRef = useRef(false);

  useEffect(() => {
    wicketAlertsRef.current = wicketAlertsEnabled;
  }, [wicketAlertsEnabled]);

  const triggerWicketAlert = useCallback((ball: BallRecord) => {
    const desc = `${ball.dismissedBatter || ball.batter} out (${ball.wicketType || 'out'}) · ${ball.bowler}`;
    setLastWicketFlash(desc);
    if (wicketFlashTimerRef.current) {
      window.clearTimeout(wicketFlashTimerRef.current);
    }
    wicketFlashTimerRef.current = window.setTimeout(() => {
      setLastWicketFlash(null);
    }, 5500);

    if (
      wicketAlertsRef.current &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification('WICKET · Krikbuzz Live', {
          body: `${desc} — ${ball.battingTeam}`,
          icon: '/pwa-192x192.png',
          tag: `wicket-${ball.matchId}-${ball.seq}`,
        });
      } catch {
        // Ignore notification errors in restricted contexts
      }
    }
  }, []);

  const toggleWicketAlerts = useCallback(async () => {
    if (wicketAlertsEnabled) {
      setWicketAlertsEnabled(false);
      return;
    }
    if (typeof Notification === 'undefined') {
      setWicketAlertsEnabled(true);
      return;
    }
    if (Notification.permission === 'granted') {
      setWicketAlertsEnabled(true);
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setWicketAlertsEnabled(perm === 'granted');
    } catch {
      setWicketAlertsEnabled(true);
    }
  }, [wicketAlertsEnabled]);

  const refreshMyPredictions = useCallback(
    async (targetMatchId: string, activeToken: string | null) => {
      if (!activeToken) {
        setMyPredictions([]);
        return;
      }
      try {
        const res = await api.getMyPredictions(targetMatchId, activeToken);
        setMyPredictions(res.predictions);
      } catch {
        // Ignore transient failure
      }
    },
    [],
  );

  // Initial load for selected match (with offline scorecard cache fallback)
  const loadMatch = useCallback(
    async (targetMatchId: string) => {
      setLoading(true);
      setLoadError(null);
      try {
        const [matchesRes, detailRes, ballsRes, lbRes, chatRes] = await Promise.all([
          api.listMatches(),
          api.getMatchDetail(targetMatchId),
          api.getBallsSince(targetMatchId, 0),
          api.getLeaderboard(targetMatchId),
          api.getChat(targetMatchId),
        ]);

        setMatches(matchesRes.matches);
        setActiveMatch(detailRes.match);
        setScoreboard(detailRes.scoreboard);
        setInningsSummaries(detailRes.inningsSummaries);
        setConnectedFans(detailRes.connectedFans);
        setLeaderboard(lbRes.leaderboard);
        setChatMessages(chatRes.messages);
        setCachedAt(null);

        currentEditionRef.current = detailRes.match.edition;
        const editionBalls = ballsRes.balls.filter((b) => b.edition === detailRes.match.edition);
        setBalls(editionBalls);
        const maxSeq = ballsRes.balls.reduce((acc, b) => Math.max(acc, b.seq), 0);
        lastSeqRef.current = maxSeq;

        saveScorecardSnapshot(targetMatchId, {
          match: detailRes.match,
          scoreboard: detailRes.scoreboard,
          recentBalls: editionBalls,
          inningsSummaries: detailRes.inningsSummaries,
        });
      } catch (err) {
        const cached = loadScorecardSnapshot(targetMatchId);
        if (cached) {
          setActiveMatch(cached.match);
          setScoreboard(cached.scoreboard);
          setBalls(cached.recentBalls);
          setInningsSummaries(cached.inningsSummaries);
          setCachedAt(cached.savedAt);
          setWsStatus('offline');
          currentEditionRef.current = cached.match.edition;
          lastSeqRef.current = cached.recentBalls.reduce((acc, b) => Math.max(acc, b.seq), 0);
        } else {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load live match data.',
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    lastSeqRef.current = 0;
    loadMatch(matchId);
    refreshMyPredictions(matchId, token);
  }, [matchId, loadMatch, refreshMyPredictions, token]);

  // Real-time WebSocket connection with automatic reconnect replay (`since=<lastSeq>`)
  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;
      setWsStatus((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));

      ws = new WebSocket(url);

      ws.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        setWsStatus('connected');
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        try {
          const data = JSON.parse(event.data) as {
            type: string;
            seq?: number;
            replayed?: boolean;
            ball?: BallRecord;
            scoreboard?: MatchScoreboard;
            commentary?: string;
            message?: ChatMessage;
            leaderboard?: LeaderboardEntry[];
            inningsSummary?: InningsSummaryRecord;
            match?: MatchSummary;
          };

          if (data.type === 'ball' && data.ball) {
            const incoming = data.ball;
            if (typeof incoming.seq === 'number' && incoming.seq > lastSeqRef.current) {
              lastSeqRef.current = incoming.seq;
            }
            if (incoming.edition === currentEditionRef.current) {
              setBalls((prev) => mergeBallsIdempotent(prev, [incoming]));
            }
            if (data.scoreboard) {
              setScoreboard(data.scoreboard);
            }
            if (incoming.isWicket && !data.replayed) {
              triggerWicketAlert(incoming);
            }
          } else if (data.type === 'commentary' && typeof data.seq === 'number' && data.commentary) {
            const targetSeq = data.seq;
            const text = data.commentary;
            setBalls((prev) =>
              prev.map((b) => (b.seq === targetSeq ? { ...b, commentary: text } : b)),
            );
          } else if (data.type === 'chat' && data.message) {
            const msg = data.message;
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              return [...prev, msg].slice(-80);
            });
          } else if (data.type === 'leaderboard' && Array.isArray(data.leaderboard)) {
            setLeaderboard(data.leaderboard);
            if (token) {
              refreshMyPredictions(matchId, token);
            }
          } else if (data.type === 'innings_summary' && data.inningsSummary) {
            const summary = data.inningsSummary;
            setInningsSummaries((prev) => {
              const filtered = prev.filter(
                (s) => !(s.edition === summary.edition && s.innings === summary.innings),
              );
              return [...filtered, summary].sort((a, b) => a.innings - b.innings);
            });
          } else if (data.type === 'score_reset' && data.match && data.scoreboard) {
            currentEditionRef.current = data.match.edition;
            setActiveMatch(data.match);
            setScoreboard(data.scoreboard);
            setBalls([]);
            setInningsSummaries([]);
            setMyPredictions([]);
          } else if (data.type === 'match_status' && data.scoreboard) {
            setScoreboard(data.scoreboard);
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setWsStatus(navigator.onLine ? 'reconnecting' : 'offline');
        attempt += 1;
        const delay = Math.min(8000, 600 * Math.pow(1.6, attempt));
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    const handleOnline = () => {
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        attempt = 0;
        connect();
      }
    };
    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [matchId, token, refreshMyPredictions, triggerWicketAlert]);

  // Keep offline scorecard snapshot fresh whenever live scoreboard updates
  useEffect(() => {
    if (activeMatch && scoreboard) {
      saveScorecardSnapshot(matchId, {
        match: activeMatch,
        scoreboard,
        recentBalls: balls,
        inningsSummaries,
      });
    }
  }, [matchId, activeMatch, scoreboard, balls, inningsSummaries]);

  const handleSubmitPrediction = async (
    innings: 1 | 2,
    over: number,
    bucket: PredictionBucket,
  ) => {
    if (!token) throw new Error('Please sign in first.');
    const res = await api.submitPrediction(matchId, { innings, over, bucket }, token);
    setMyPredictions((prev) => [res.prediction, ...prev]);
    setLeaderboard(res.leaderboard);
  };

  const handleSendChat = async (text: string) => {
    if (!token) throw new Error('Please sign in first.');
    const res = await api.sendChat(matchId, text, token);
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === res.message.id)) return prev;
      return [...prev, res.message].slice(-80);
    });
  };

  const handleAuthenticated = (newToken: string, newUser: User) => {
    setToken(newToken);
    setUser(newUser);
    refreshMyPredictions(matchId, newToken);
  };

  const handleSignOut = () => {
    setToken(null);
    setUser(null);
    setMyPredictions([]);
  };

  const handleSelectNav = (tab: MainTab) => {
    setDesktopTab(tab);
    setMobileTab(tab);
  };

  return (
    <div className="min-h-screen bg-[#F6F8F7] pb-20 text-[#102019] md:pb-8">
      {/* Top Bar Contract: Single row, 3 zones, <= 56px height */}
      <header className="sticky top-0 z-30 h-14 border-b border-[#DCE4E0] bg-white/92 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-6 px-4 sm:px-6">
          {/* Zone 1: Brand wordmark only */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              handleSelectNav('live');
            }}
            className="whitespace-nowrap shrink-0 font-display text-2xl font-bold tracking-tight text-[#0D1F18]"
          >
            Krikbuzz Live
          </a>

          {/* Zone 2: Clean single-line text nav links (desktop) */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 text-sm font-medium text-[#4F665C] md:flex"
          >
            {(
              [
                { id: 'live', label: 'Live Feed' },
                { id: 'scorecard', label: 'Scorecard' },
                { id: 'predict', label: 'Predict' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                className={`whitespace-nowrap shrink-0 border-b-2 py-4 transition-colors ${
                  desktopTab === item.id
                    ? 'border-[#0F764A] text-[#0D1F18]'
                    : 'border-transparent hover:text-[#0D1F18]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Single primary action / user account */}
          <div className="flex shrink-0 items-center gap-2">
            <PWAInstallButton />
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                title={`Signed in as ${user.name} (${user.role}). Click to sign out.`}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#DCE4E0] bg-white px-3 text-xs font-medium text-[#0D1F18] transition-colors hover:bg-[#EFF3F1]"
              >
                <span className="max-w-[110px] truncate">{user.name}</span>
                <LogOut className="h-3.5 w-3.5 text-[#546B61]" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="min-h-[38px] shrink-0 whitespace-nowrap rounded-lg bg-[#0D1F18] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#17362A]"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="top" className="mx-auto max-w-7xl space-y-4 px-4 pt-4 sm:px-6 sm:pt-5">
        <OfflineBanner cachedAt={cachedAt} />

        {loadError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#BE123C]/25 bg-[#FFF1F2] p-4 text-sm text-[#9F1239]"
          >
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => loadMatch(matchId)}
              className="min-h-[38px] rounded-lg bg-[#9F1239] px-3 text-xs font-semibold text-white"
            >
              Retry
            </button>
          </div>
        )}

        <ScoreboardHero
          matches={matches}
          activeMatch={activeMatch}
          scoreboard={scoreboard}
          wsStatus={wsStatus}
          connectedFans={connectedFans}
          wicketAlertsEnabled={wicketAlertsEnabled}
          onToggleWicketAlerts={toggleWicketAlerts}
          onSelectMatch={(nextId) => {
            if (nextId !== matchId) setMatchId(nextId);
          }}
          lastWicketFlash={lastWicketFlash}
        />

        {/* Admin-only simulation controls */}
        {user?.role === 'admin' && token && (
          <AdminControls matchId={matchId} token={token} isDemo={matchId === 'demo'} />
        )}

        {/* Desktop 2-column match centre layout */}
        <div className="hidden gap-5 lg:grid lg:grid-cols-12 lg:items-start">
          <div className="space-y-4 lg:col-span-7">
            {desktopTab === 'live' && (
              <BallFeed
                balls={balls}
                inningsSummaries={inningsSummaries}
                loading={loading}
              />
            )}
            {desktopTab === 'scorecard' && <ScorecardView scoreboard={scoreboard} />}
            {desktopTab === 'predict' && (
              <PredictPanel
                scoreboard={scoreboard}
                user={user}
                myPredictions={myPredictions}
                leaderboard={leaderboard}
                onSubmitPrediction={handleSubmitPrediction}
                onOpenAuth={() => setAuthModalOpen(true)}
              />
            )}
          </div>

          <aside className="space-y-4 lg:col-span-5">
            <AskMatchPanel matchId={matchId} token={token} />
            <ChatPanel
              messages={chatMessages}
              user={user}
              onSendMessage={handleSendChat}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          </aside>
        </div>

        {/* Mobile & Tablet single-column tabbed view */}
        <div className="lg:hidden">
          {mobileTab === 'live' && (
            <BallFeed
              balls={balls}
              inningsSummaries={inningsSummaries}
              loading={loading}
            />
          )}
          {mobileTab === 'scorecard' && <ScorecardView scoreboard={scoreboard} />}
          {mobileTab === 'predict' && (
            <PredictPanel
              scoreboard={scoreboard}
              user={user}
              myPredictions={myPredictions}
              leaderboard={leaderboard}
              onSubmitPrediction={handleSubmitPrediction}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          )}
          {mobileTab === 'chat' && (
            <ChatPanel
              messages={chatMessages}
              user={user}
              onSendMessage={handleSendChat}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
          )}
          {mobileTab === 'ask' && <AskMatchPanel matchId={matchId} token={token} />}
        </div>
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (56px height, total sticky <= 112px) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#DCE4E0] bg-white/95 backdrop-blur-md md:hidden pb-safe"
      >
        <div className="grid h-14 grid-cols-5 items-center">
          {(
            [
              { id: 'live', label: 'Live', icon: Radio },
              { id: 'scorecard', label: 'Card', icon: ClipboardList },
              { id: 'predict', label: 'Predict', icon: Trophy },
              { id: 'chat', label: 'Chat', icon: MessageSquare },
              { id: 'ask', label: 'Ask', icon: Mic },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = mobileTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMobileTab(item.id);
                  if (item.id === 'live' || item.id === 'scorecard' || item.id === 'predict') {
                    setDesktopTab(item.id);
                  }
                }}
                aria-current={active ? 'page' : undefined}
                className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                  active ? 'text-[#0F764A]' : 'text-[#546B61]'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}
