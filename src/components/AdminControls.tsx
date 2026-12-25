import React, { useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { api } from '../lib/api';

interface AdminControlsProps {
  matchId: string;
  token: string;
  isDemo: boolean;
}

export const AdminControls: React.FC<AdminControlsProps> = ({ matchId, token, isDemo }) => {
  const [busy, setBusy] = useState(false);
  const [paused, setPaused] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const runAction = async (payload: Record<string, unknown>, label: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.simulate(matchId, payload, token);
      if (res.status === 'paused') setPaused(true);
      if (res.status === 'running') setPaused(false);
      setFeedback(label);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Admin simulation controls"
      className="rounded-2xl border border-[#DCE4E0] bg-white px-4 py-3 sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-[#546B61]">
          <span className="font-semibold text-[#0D1F18]">Admin controls</span>
          <span aria-hidden="true"> · </span>
          <span>Match {matchId}</span>
          {feedback && (
            <>
              <span aria-hidden="true"> · </span>
              <span className="text-[#0F764A]">{feedback}</span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => runAction({ action: 'ball' }, 'Random ball bowled')}
            className="min-h-[36px] rounded-lg bg-[#0D1F18] px-3 text-xs font-medium text-white hover:bg-[#17362A] disabled:opacity-50"
          >
            Next ball
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => runAction({ action: 'ball', runsBatter: 4 }, 'Four added')}
            className="min-h-[36px] rounded-lg bg-[#1D4ED8] px-2.5 font-mono text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            4
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => runAction({ action: 'ball', runsBatter: 6 }, 'Six added')}
            className="min-h-[36px] rounded-lg bg-[#D97706] px-2.5 font-mono text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            6
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction({ action: 'ball', isWicket: true, wicketType: 'bowled' }, 'Wicket triggered')
            }
            className="min-h-[36px] rounded-lg bg-[#BE123C] px-2.5 font-mono text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            W
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction({ action: 'ball', extraType: 'WD', extras: 1 }, 'Wide added')
            }
            className="min-h-[36px] rounded-lg bg-[#6D28D9] px-2.5 font-mono text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            WD
          </button>
          {isDemo && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                runAction(
                  { action: paused ? 'resume' : 'pause' },
                  paused ? 'Simulator resumed' : 'Simulator paused',
                )
              }
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#DCE4E0] px-2.5 text-xs font-medium text-[#102019] hover:bg-[#F2F6F4]"
            >
              {paused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{paused ? 'Resume' : 'Pause'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => runAction({ action: 'reset' }, 'Match reset')}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#DCE4E0] px-2.5 text-xs font-medium text-[#102019] hover:bg-[#F2F6F4]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      </div>
    </section>
  );
};
