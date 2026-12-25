import React, { useState } from 'react';
import { Lock, Trophy } from 'lucide-react';
import type {
  LeaderboardEntry,
  MatchScoreboard,
  PredictionBucket,
  PredictionRecord,
  User,
} from '../types';

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Quiet over or wickets' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady rotation' },
  { value: '11+', label: '11+ runs', hint: 'Boundary burst' },
];

interface PredictPanelProps {
  scoreboard: MatchScoreboard | null;
  user: User | null;
  myPredictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  onSubmitPrediction: (innings: 1 | 2, over: number, bucket: PredictionBucket) => Promise<void>;
  onOpenAuth: () => void;
}

export const PredictPanel: React.FC<PredictPanelProps> = ({
  scoreboard,
  user,
  myPredictions,
  leaderboard,
  onSubmitPrediction,
  onOpenAuth,
}) => {
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!scoreboard) {
    return (
      <div className="rounded-2xl border border-[#DCE4E0] bg-white p-6 text-sm text-[#546B61]">
        Loading predictions…
      </div>
    );
  }

  const targetInnings: 1 | 2 =
    scoreboard.status === 'innings_break' ? 2 : scoreboard.currentInnings;
  const targetOver =
    scoreboard.status === 'innings_break'
      ? 1
      : scoreboard.nextOpenPredictionOver;

  const isClosed =
    scoreboard.status === 'completed' || targetOver > scoreboard.oversLimit;

  const alreadyPredicted = myPredictions.find(
    (p) => p.innings === targetInnings && p.over === targetOver,
  );

  const handleSubmit = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      await onSubmitPrediction(targetInnings, targetOver, selectedBucket);
      setSuccess(`Locked in ${selectedBucket} runs for Innings ${targetInnings}, Over ${targetOver}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit prediction.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[#DCE4E0] bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold text-[#0D1F18]">
              Over Predictor
            </h2>
            <p className="text-xs text-[#546B61]">
              Exact bucket: 10 pts · Adjacent bucket: 3 pts · Locks when over begins
            </p>
          </div>
          {!isClosed && (
            <span className="font-mono text-xs font-semibold text-[#0F764A] tabular-nums">
              Inn {targetInnings} · Over {targetOver} open
            </span>
          )}
        </div>

        {isClosed ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#F2F6F4] p-4 text-sm text-[#4F665C]">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {scoreboard.status === 'completed'
                ? 'Match completed. Predictions reopen when the next fixture begins.'
                : 'Final over is underway — all overs for this innings are locked.'}
            </span>
          </div>
        ) : alreadyPredicted ? (
          <div className="mt-4 rounded-xl border border-[#0F764A]/25 bg-[#0F764A]/5 p-4 text-sm text-[#0D1F18]">
            You predicted{' '}
            <strong className="font-mono">{alreadyPredicted.bucket}</strong> runs for
            Innings {alreadyPredicted.innings}, Over {alreadyPredicted.over}. Points score
            automatically after ball 6.
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Select runs bucket">
              {BUCKETS.map((b) => {
                const active = selectedBucket === b.value;
                return (
                  <button
                    key={b.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setSelectedBucket(b.value)}
                    className={`min-h-[58px] rounded-xl border p-2.5 text-left transition-colors ${
                      active
                        ? 'border-[#0F764A] bg-[#0F764A] text-white'
                        : 'border-[#DCE4E0] bg-[#F8FAF9] text-[#102019] hover:border-[#0F764A]/50'
                    }`}
                  >
                    <div className="font-mono text-sm font-semibold tabular-nums">
                      {b.label}
                    </div>
                    <div className={`mt-0.5 text-[11px] ${active ? 'text-white/80' : 'text-[#546B61]'}`}>
                      {b.hint}
                    </div>
                  </button>
                );
              })}
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-[#BE123C]">
                {error}
              </p>
            )}
            {success && (
              <p role="status" className="text-xs font-medium text-[#0F764A]">
                {success}
              </p>
            )}

            <button
              type="button"
              onClick={handleSubmit}
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl bg-[#0D1F18] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#17362A] disabled:opacity-60"
            >
              {!user
                ? 'Sign in to submit prediction'
                : submitting
                  ? 'Saving prediction…'
                  : `Predict ${selectedBucket} for Over ${targetOver}`}
            </button>
          </div>
        )}

        {/* Current user's recent predictions */}
        {myPredictions.length > 0 && (
          <div className="mt-5 border-t border-[#EBF0ED] pt-4">
            <h3 className="mb-2 text-xs font-semibold text-[#546B61]">Your Predictions</h3>
            <ul className="divide-y divide-[#F0F4F2] text-sm">
              {myPredictions.slice(0, 6).map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="text-[#102019]">
                    Inn {p.innings} · Over {p.over} ·{' '}
                    <span className="font-mono font-medium">{p.bucket}</span>
                  </span>
                  {p.scored ? (
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        p.points === 10
                          ? 'text-[#0F764A]'
                          : p.points === 3
                            ? 'text-[#B45309]'
                            : 'text-[#64748B]'
                      }`}
                    >
                      {p.actualRuns} runs · +{p.points} pts
                    </span>
                  ) : (
                    <span className="text-xs text-[#546B61]">Pending</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Live Leaderboard */}
      <section className="rounded-2xl border border-[#DCE4E0] bg-white p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-[#B45309]" aria-hidden="true" />
            <h2 className="font-display text-xl font-bold text-[#0D1F18]">Leaderboard</h2>
          </div>
          <span className="text-xs text-[#546B61]">{leaderboard.length} fans</span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="py-6 text-center text-sm text-[#546B61]">
            No predictions yet. Pick the next over bucket to claim the top spot.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#DCE4E0] text-xs font-medium text-[#546B61]">
                  <th className="py-2 pr-2 font-medium">#</th>
                  <th className="py-2 pr-3 font-medium">Fan</th>
                  <th className="px-2 py-2 text-right font-medium">Exact</th>
                  <th className="px-2 py-2 text-right font-medium">Near</th>
                  <th className="py-2 pl-2 text-right font-medium">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F0]">
                {leaderboard.map((row) => (
                  <tr
                    key={row.userId}
                    className={user?.id === row.userId ? 'bg-[#0F764A]/5' : ''}
                  >
                    <td className="py-2.5 pr-2 font-mono text-xs text-[#546B61] tabular-nums">
                      {row.rank}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-[#102019]">
                      {row.name}
                      {user?.id === row.userId ? ' (You)' : ''}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-xs text-[#546B61] tabular-nums">
                      {row.exactHits}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-xs text-[#546B61] tabular-nums">
                      {row.adjacentHits}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-mono font-semibold text-[#0F764A] tabular-nums">
                      {row.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
