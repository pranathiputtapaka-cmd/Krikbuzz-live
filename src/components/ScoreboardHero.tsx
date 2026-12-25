import React from 'react';
import { Bell, BellOff, Radio, WifiOff } from 'lucide-react';
import type { ExtraType, MatchScoreboard, MatchSummary } from '../types';

const STADIUM_HERO = '/src/assets/images/cricket_stadium_hero_1798184368166.jpg';

export type WsStatus = 'connected' | 'reconnecting' | 'offline';

interface ScoreboardHeroProps {
  matches: MatchSummary[];
  activeMatch: MatchSummary | null;
  scoreboard: MatchScoreboard | null;
  wsStatus: WsStatus;
  connectedFans: number;
  wicketAlertsEnabled: boolean;
  onToggleWicketAlerts: () => void;
  onSelectMatch: (matchId: string) => void;
  lastWicketFlash: string | null;
}

function ballChipStyle(ball: { isWicket: boolean; runsBatter: number; extraType: ExtraType }): string {
  if (ball.isWicket) return 'bg-[#BE123C] text-white border-[#FB7185]/40';
  if (ball.runsBatter === 6) return 'bg-[#D97706] text-white border-[#FCD34D]/40';
  if (ball.runsBatter === 4) return 'bg-[#1D4ED8] text-white border-[#93C5FD]/40';
  if (ball.extraType === 'WD' || ball.extraType === 'NB') {
    return 'bg-[#6D28D9] text-white border-[#C4B5FD]/40';
  }
  if (ball.runsBatter === 0 && !ball.extraType) {
    return 'bg-white/10 text-white/75 border-white/15';
  }
  return 'bg-white/20 text-white border-white/25';
}

export const ScoreboardHero: React.FC<ScoreboardHeroProps> = ({
  matches,
  activeMatch,
  scoreboard,
  wsStatus,
  connectedFans,
  wicketAlertsEnabled,
  onToggleWicketAlerts,
  onSelectMatch,
  lastWicketFlash,
}) => {
  const activeInnings = scoreboard
    ? scoreboard.currentInnings === 1
      ? scoreboard.innings1
      : scoreboard.innings2
    : null;
  const previousInnings = scoreboard && scoreboard.currentInnings === 2 ? scoreboard.innings1 : null;

  const statusLabel =
    wsStatus === 'connected' ? 'Live' : wsStatus === 'reconnecting' ? 'Syncing' : 'Offline';

  return (
    <section
      aria-label="Live match scoreboard"
      className="relative overflow-hidden rounded-2xl bg-[#0D1F18] text-white shadow-sm"
    >
      {/* Stadium floodlight backdrop with measured dark scrim for WCAG AA+ contrast */}
      <img
        src={STADIUM_HERO}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-45"
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).style.display = 'none';
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#0A1913]/92 via-[#0D1F18]/86 to-[#07130E]/94"
      />

      <div className="relative p-4 sm:p-6">
        {/* Match switcher bar */}
        {matches.length > 1 && (
          <div className="mb-4 flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
            {matches.map((m) => {
              const isSelected = activeMatch?.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectMatch(m.id)}
                  className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    isSelected
                      ? 'bg-white text-[#0D1F18]'
                      : 'bg-white/10 text-white/80 hover:bg-white/20 hover:text-white'
                  }`}
                >
                  {m.teamA.shortName} vs {m.teamB.shortName}
                  {m.status === 'live' ? ' · Live' : m.status === 'completed' ? ' · Final' : ''}
                </button>
              );
            })}
          </div>
        )}

        {/* Top metadata line — clean unboxed typography */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-white/75">
            <span className="inline-flex items-center gap-1.5 font-medium text-white">
              {wsStatus === 'offline' ? (
                <WifiOff className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              ) : (
                <Radio
                  className={`h-3.5 w-3.5 ${
                    wsStatus === 'connected' ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                  aria-hidden="true"
                />
              )}
              <span>{statusLabel}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{activeMatch?.series ?? 'Live Match'}</span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">{activeMatch?.venue ?? ''}</span>
            {connectedFans > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{connectedFans} watching</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleWicketAlerts}
            aria-pressed={wicketAlertsEnabled}
            className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              wicketAlertsEnabled
                ? 'bg-[#0F764A] text-white hover:bg-[#0D6540]'
                : 'bg-white/10 text-white/85 hover:bg-white/20'
            }`}
          >
            {wicketAlertsEnabled ? (
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{wicketAlertsEnabled ? 'Wicket alerts on' : 'Wicket alerts'}</span>
          </button>
        </div>

        {/* Main score display */}
        <div className="mt-4 grid gap-5 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h1
                className="font-display text-2xl font-bold tracking-wide text-white sm:text-3xl"
                style={{ textWrap: 'balance' }}
              >
                {activeInnings ? activeInnings.battingTeam : activeMatch?.title ?? 'Loading match'}
              </h1>
              {activeInnings && (
                <span className="text-sm text-white/70">
                  vs {activeInnings.bowlingTeam}
                </span>
              )}
            </div>

            {scoreboard && activeInnings ? (
              <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <div
                  className="font-display text-5xl font-bold leading-none tracking-tight text-white tabular-nums sm:text-6xl"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  {activeInnings.runs}/{activeInnings.wickets}
                </div>
                <div className="font-mono text-lg font-medium text-emerald-300 tabular-nums sm:text-xl">
                  {activeInnings.overs} <span className="text-sm text-white/60">/ {scoreboard.oversLimit}.0 ov</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-white/80 sm:text-sm">
                  <span className="font-mono tabular-nums">CRR {activeInnings.runRate.toFixed(2)}</span>
                  {scoreboard.requiredRunRate !== null && scoreboard.status !== 'completed' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        RRR {scoreboard.requiredRunRate.toFixed(2)}
                      </span>
                    </>
                  )}
                  {scoreboard.target !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">Target {scoreboard.target}</span>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-3 h-12 w-48 animate-pulse rounded-lg bg-white/10" />
            )}

            {/* Status / chase line + first innings summary */}
            {scoreboard && (
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/85">
                <span className="font-medium text-white">{scoreboard.recentFormLabel}</span>
                {previousInnings && (
                  <>
                    <span aria-hidden="true" className="text-white/40">·</span>
                    <span className="font-mono text-xs text-white/75 tabular-nums">
                      {previousInnings.battingShort} {previousInnings.runs}/{previousInnings.wickets} ({previousInnings.overs} ov)
                    </span>
                  </>
                )}
              </div>
            )}

            {/* Subtle inline wicket alert banner */}
            {lastWicketFlash && (
              <div
                role="alert"
                className="mt-3 rounded-lg bg-[#BE123C]/90 px-3 py-2 text-xs font-medium text-white"
              >
                WICKET — {lastWicketFlash}
              </div>
            )}
          </div>

          {/* Right side: current crease + this over */}
          {scoreboard && (
            <div className="space-y-3 border-t border-white/15 pt-3 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
              {/* Active batters & bowler */}
              <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-1">
                {scoreboard.activeBatters.length > 0 && (
                  <div className="space-y-1">
                    {scoreboard.activeBatters.map((b) => (
                      <div key={b.name} className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-white">
                          {b.name}
                          {b.isOnStrike ? '*' : ''}
                        </span>
                        <span className="shrink-0 font-mono text-white/90 tabular-nums">
                          {b.runs} <span className="text-white/60">({b.balls})</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {scoreboard.activeBowler && (
                  <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-white/80">
                    <span className="truncate">{scoreboard.activeBowler.name}</span>
                    <span className="shrink-0 font-mono text-white/90 tabular-nums">
                      {scoreboard.activeBowler.overs}-{scoreboard.activeBowler.maidens}-
                      {scoreboard.activeBowler.runs}-{scoreboard.activeBowler.wickets}
                    </span>
                  </div>
                )}
              </div>

              {/* This over balls */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs text-white/65">
                  <span>Over {scoreboard.currentOverNumber || 1}</span>
                  <span className="font-mono tabular-nums">
                    Seq #{scoreboard.lastSeq}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5" aria-label="Deliveries in current over">
                  {scoreboard.currentOverBalls.length === 0 ? (
                    <span className="text-xs text-white/55">Waiting for first ball…</span>
                  ) : (
                    scoreboard.currentOverBalls.map((b) => (
                      <span
                        key={b.seq}
                        className={`inline-flex h-8 min-w-[2rem] items-center justify-center rounded-md border px-1.5 font-mono text-xs font-semibold tabular-nums ${ballChipStyle(
                          b,
                        )}`}
                      >
                        {b.label}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
