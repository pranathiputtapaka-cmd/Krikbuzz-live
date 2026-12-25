import React, { useMemo, useState } from 'react';
import type { BallRecord, InningsSummaryRecord } from '../types';

type FeedFilter = 'all' | 'boundaries' | 'wickets';

interface BallFeedProps {
  balls: BallRecord[];
  inningsSummaries: InningsSummaryRecord[];
  loading: boolean;
}

function outcomeBadgeClass(ball: BallRecord): { bg: string; label: string } {
  if (ball.isWicket) return { bg: 'bg-[#BE123C] text-white', label: 'W' };
  if (ball.extraType === 'WD') return { bg: 'bg-[#6D28D9] text-white', label: ball.extras > 1 ? `WD+${ball.extras - 1}` : 'WD' };
  if (ball.extraType === 'NB') return { bg: 'bg-[#6D28D9] text-white', label: ball.runsBatter > 0 ? `NB+${ball.runsBatter}` : 'NB' };
  if (ball.extraType === 'B') return { bg: 'bg-slate-600 text-white', label: `B${ball.extras}` };
  if (ball.extraType === 'LB') return { bg: 'bg-slate-600 text-white', label: `LB${ball.extras}` };
  if (ball.runsBatter === 6) return { bg: 'bg-[#D97706] text-white', label: '6' };
  if (ball.runsBatter === 4) return { bg: 'bg-[#1D4ED8] text-white', label: '4' };
  if (ball.runsBatter === 0) return { bg: 'bg-slate-200 text-slate-700', label: '0' };
  return { bg: 'bg-[#E6F0EC] text-[#0D1F18]', label: String(ball.runsBatter) };
}

export const BallFeed: React.FC<BallFeedProps> = ({ balls, inningsSummaries, loading }) => {
  const [filter, setFilter] = useState<FeedFilter>('all');

  const orderedBalls = useMemo(() => {
    const rev = [...balls].reverse();
    if (filter === 'boundaries') return rev.filter((b) => b.runsBatter === 4 || b.runsBatter === 6);
    if (filter === 'wickets') return rev.filter((b) => b.isWicket);
    return rev;
  }, [balls, filter]);

  if (loading && balls.length === 0) {
    return (
      <div className="space-y-3 rounded-2xl border border-[#DCE4E0] bg-white p-5">
        <div className="h-5 w-40 animate-pulse rounded bg-slate-200" />
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="flex gap-3 border-t border-[#EBF0ED] pt-3">
            <div className="h-9 w-9 shrink-0 animate-pulse rounded-lg bg-slate-200" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-32 animate-pulse rounded bg-slate-200" />
              <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* G2: Innings summaries with 3 highlights */}
      {inningsSummaries.length > 0 && (
        <div className="space-y-3">
          {inningsSummaries.map((s) => (
            <article
              key={`${s.edition}-${s.innings}`}
              className="rounded-2xl border border-[#DCE4E0] bg-white p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-xl font-bold text-[#0D1F18]">
                  Innings {s.innings} Summary · {s.battingTeam}
                </h2>
                <span className="font-mono text-sm font-semibold text-[#0F764A] tabular-nums">
                  {s.scoreLine}
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-[#33483F]">{s.summary}</p>
              <ul className="mt-3 space-y-1.5 border-t border-[#EBF0ED] pt-3 text-sm text-[#102019]">
                {s.highlights.map((h, idx) => (
                  <li key={idx} className="flex gap-2.5">
                    <span className="font-mono text-xs font-semibold text-[#0F764A] tabular-nums mt-0.5">
                      0{idx + 1}.
                    </span>
                    <span className="leading-relaxed">{h}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      )}

      {/* Ball-by-ball commentary list */}
      <section className="rounded-2xl border border-[#DCE4E0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EBF0ED] px-4 py-3 sm:px-5">
          <div>
            <h2 className="font-display text-xl font-bold text-[#0D1F18]">Ball-by-Ball</h2>
            <p className="text-xs text-[#546B61]">
              Live commentary generated from match data
            </p>
          </div>
          <div
            role="tablist"
            aria-label="Filter deliveries"
            className="flex items-center gap-1 rounded-lg bg-[#EFF3F1] p-1"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'boundaries', label: '4s & 6s' },
                { id: 'wickets', label: 'Wickets' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`min-h-[34px] whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  filter === tab.id
                    ? 'bg-white text-[#0D1F18] shadow-xs'
                    : 'text-[#4F665C] hover:text-[#0D1F18]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {orderedBalls.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-[#546B61]">
            {balls.length === 0
              ? 'No deliveries bowled yet. Waiting for the first ball…'
              : `No ${filter} recorded in this innings yet.`}
          </div>
        ) : (
          <ol className="divide-y divide-[#EBF0ED]" aria-live="polite" aria-relevant="additions">
            {orderedBalls.slice(0, 60).map((ball, index) => {
              const badge = outcomeBadgeClass(ball);
              const overDisplay = `${ball.over - 1}.${ball.ballInOver}`;
              return (
                <li
                  key={`${ball.matchId}-${ball.seq}`}
                  className={`flex items-start gap-3.5 px-4 py-3.5 sm:px-5 ${
                    index === 0 ? 'animate-ball-arrive bg-[#F8FAF9]' : ''
                  }`}
                >
                  <div className="flex w-11 shrink-0 flex-col items-center gap-1 pt-0.5">
                    <span className="font-mono text-xs font-medium text-[#546B61] tabular-nums">
                      {overDisplay}
                    </span>
                    <span
                      className={`inline-flex h-8 min-w-[2.25rem] items-center justify-center rounded-md px-1 font-mono text-xs font-semibold tabular-nums ${badge.bg}`}
                    >
                      {badge.label}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#546B61]">
                      <span className="font-semibold text-[#102019]">
                        {ball.bowler} to {ball.batter}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">#{ball.seq}</span>
                      {ball.isWicket && ball.wicketType && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#BE123C]">
                            Out ({ball.wicketType})
                          </span>
                        </>
                      )}
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-[#1E332B]">
                      {ball.commentary || 'Updating commentary…'}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
};
