import React, { useState } from 'react';
import type { MatchScoreboard } from '../types';

interface ScorecardViewProps {
  scoreboard: MatchScoreboard | null;
}

export const ScorecardView: React.FC<ScorecardViewProps> = ({ scoreboard }) => {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(scoreboard?.currentInnings ?? 1);

  if (!scoreboard) {
    return (
      <div className="rounded-2xl border border-[#DCE4E0] bg-white p-6 text-sm text-[#546B61]">
        Scorecard is loading…
      </div>
    );
  }

  const inn = selectedInnings === 1 ? scoreboard.innings1 : scoreboard.innings2;
  const maxOverRuns = Math.max(10, ...inn.overSummaries.map((o) => o.runs));

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[#DCE4E0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EBF0ED] px-4 py-3 sm:px-5">
          <h2 className="font-display text-xl font-bold text-[#0D1F18]">Scorecard</h2>
          <div className="flex items-center gap-1 rounded-lg bg-[#EFF3F1] p-1">
            {([1, 2] as const).map((n) => {
              const target = n === 1 ? scoreboard.innings1 : scoreboard.innings2;
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => setSelectedInnings(n)}
                  className={`min-h-[36px] whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium transition-colors tabular-nums ${
                    selectedInnings === n
                      ? 'bg-white text-[#0D1F18] shadow-xs'
                      : 'text-[#4F665C] hover:text-[#0D1F18]'
                  }`}
                >
                  {target.battingShort} {target.runs}/{target.wickets}
                </button>
              );
            })}
          </div>
        </div>

        {inn.batters.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-[#546B61]">
            Innings {selectedInnings} has not started yet.
          </div>
        ) : (
          <div className="space-y-5 p-4 sm:p-5">
            {/* Batting table */}
            <div>
              <div className="mb-2 flex items-baseline justify-between">
                <h3 className="text-sm font-semibold text-[#102019]">
                  {inn.battingTeam} Batting
                </h3>
                <span className="font-mono text-xs text-[#546B61] tabular-nums">
                  {inn.runs}/{inn.wickets} ({inn.overs} ov · RR {inn.runRate.toFixed(2)})
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[440px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#DCE4E0] text-xs font-medium text-[#546B61]">
                      <th className="py-2 pr-3 font-medium">Batter</th>
                      <th className="px-2 py-2 text-right font-medium">R</th>
                      <th className="px-2 py-2 text-right font-medium">B</th>
                      <th className="px-2 py-2 text-right font-medium">4s</th>
                      <th className="px-2 py-2 text-right font-medium">6s</th>
                      <th className="py-2 pl-2 text-right font-medium">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF2F0]">
                    {inn.batters.map((b) => (
                      <tr key={b.name}>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-[#102019]">
                            {b.name}
                            {b.isOnStrike ? '*' : ''}
                          </div>
                          <div className="text-xs text-[#5D7369]">{b.dismissal}</div>
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono font-semibold text-[#0D1F18] tabular-nums">
                          {b.runs}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-[#546B61] tabular-nums">
                          {b.balls}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-[#546B61] tabular-nums">
                          {b.fours}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-[#546B61] tabular-nums">
                          {b.sixes}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono text-[#546B61] tabular-nums">
                          {b.strikeRate.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#EBF0ED] pt-2.5 text-xs text-[#546B61]">
                <span>Extras</span>
                <span className="font-mono tabular-nums">
                  {inn.extras.total} (wd {inn.extras.wides}, nb {inn.extras.noBalls}, b {inn.extras.byes}, lb {inn.extras.legByes})
                </span>
              </div>
            </div>

            {/* Bowling table */}
            <div className="border-t border-[#EBF0ED] pt-4">
              <h3 className="mb-2 text-sm font-semibold text-[#102019]">
                {inn.bowlingTeam} Bowling
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#DCE4E0] text-xs font-medium text-[#546B61]">
                      <th className="py-2 pr-3 font-medium">Bowler</th>
                      <th className="px-2 py-2 text-right font-medium">O</th>
                      <th className="px-2 py-2 text-right font-medium">M</th>
                      <th className="px-2 py-2 text-right font-medium">R</th>
                      <th className="px-2 py-2 text-right font-medium">W</th>
                      <th className="py-2 pl-2 text-right font-medium">Econ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF2F0]">
                    {inn.bowlers.map((b) => (
                      <tr key={b.name}>
                        <td className="py-2.5 pr-3 font-medium text-[#102019]">
                          {b.name}
                          {b.isCurrent ? '*' : ''}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-[#546B61] tabular-nums">
                          {b.overs}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-[#546B61] tabular-nums">
                          {b.maidens}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono text-[#546B61] tabular-nums">
                          {b.runs}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono font-semibold text-[#BE123C] tabular-nums">
                          {b.wickets}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono text-[#546B61] tabular-nums">
                          {b.economy.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Over-by-over Manhattan Chart */}
            {inn.overSummaries.length > 0 && (
              <div className="border-t border-[#EBF0ED] pt-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#102019]">Runs per Over</h3>
                  <span className="text-xs text-[#546B61]">Red dot marks wicket over</span>
                </div>
                <div className="flex h-36 items-end gap-2 sm:gap-3" role="img" aria-label="Over by over runs bar chart">
                  {inn.overSummaries.map((ov) => {
                    const heightPct = Math.max(8, Math.round((ov.runs / maxOverRuns) * 100));
                    return (
                      <div key={ov.over} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                        <span className="font-mono text-[11px] font-medium text-[#33483F] tabular-nums">
                          {ov.runs}
                        </span>
                        <div className="relative flex w-full max-w-[44px] flex-1 items-end">
                          <div
                            className={`w-full rounded-t-md transition-all duration-200 ${
                              ov.complete ? 'bg-[#0F764A]' : 'bg-[#0F764A]/55'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          >
                            {ov.wickets > 0 && (
                              <span
                                title={`${ov.wickets} wicket(s)`}
                                className="mx-auto mt-1 block h-2 w-2 rounded-full bg-[#BE123C] ring-2 ring-white"
                              />
                            )}
                          </div>
                        </div>
                        <span className="font-mono text-[11px] text-[#546B61] tabular-nums">
                          {ov.over}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Fall of wickets */}
            {inn.fallOfWickets.length > 0 && (
              <div className="border-t border-[#EBF0ED] pt-4">
                <h3 className="mb-2 text-sm font-semibold text-[#102019]">Fall of Wickets</h3>
                <p className="font-mono text-xs leading-relaxed text-[#4F665C] tabular-nums">
                  {inn.fallOfWickets
                    .map((f) => `${f.wicketNumber}-${f.score} (${f.batter}, ${f.overs})`)
                    .join(' · ')}
                </p>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
