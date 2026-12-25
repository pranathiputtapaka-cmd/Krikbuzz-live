import React, { useRef, useState } from 'react';
import { Mic, MicOff, Send } from 'lucide-react';
import { api } from '../lib/api';
import type { AskResponse } from '../types';

interface AskEntry {
  id: number;
  question: string;
  response: AskResponse;
}

interface AskMatchPanelProps {
  matchId: string;
  token: string | null;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'Who took the most wickets?',
  'How many runs were scored in the last over?',
];

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const AskMatchPanel: React.FC<AskMatchPanelProps> = ({ matchId, token }) => {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<AskEntry[]>([]);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const submitQuestion = async (rawQ: string) => {
    const q = rawQ.trim();
    if (q.length < 3 || asking) return;
    setError(null);
    setAsking(true);
    try {
      const response = await api.askMatch(matchId, q, token);
      setHistory((prev) => [{ id: Date.now(), question: q, response }, ...prev].slice(0, 8));
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to answer right now.');
    } finally {
      setAsking(false);
    }
  };

  const toggleVoice = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setError('Voice input is not supported in this browser. Type your question instead.');
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setQuestion(transcript);
          submitQuestion(transcript);
        }
      };
      rec.onerror = () => {
        setListening(false);
        setError('Could not capture voice audio. Check microphone permissions.');
      };
      rec.onend = () => {
        setListening(false);
      };
      recognitionRef.current = rec;
      setListening(true);
      setError(null);
      rec.start();
    } catch {
      setListening(false);
      setError('Unable to start microphone input.');
    }
  };

  return (
    <section
      aria-label="Ask the match"
      className="rounded-2xl border border-[#DCE4E0] bg-white p-4 sm:p-5"
    >
      <div>
        <h2 className="font-display text-xl font-bold text-[#0D1F18]">Ask the Match</h2>
        <p className="text-xs text-[#546B61]">
          Grounded strictly in stored scorecard data — never invents stats
        </p>
      </div>

      {/* Quick suggestion buttons */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => submitQuestion(s)}
            disabled={asking}
            className="min-h-[34px] rounded-lg border border-[#DCE4E0] bg-[#F8FAF9] px-2.5 py-1 text-xs font-medium text-[#1E332B] transition-colors hover:border-[#0F764A]/50 hover:bg-[#EFF5F2] disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      {/* Question input with Voice Mic button */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitQuestion(question);
        }}
        className="mt-3 flex items-center gap-2"
      >
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-match-input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about scores, wickets, overs…"
          className="min-h-[44px] flex-1 rounded-xl border border-[#DCE4E0] bg-[#F8FAF9] px-3 text-sm text-[#102019] placeholder:text-[#6D8279] focus:border-[#0F764A] focus:bg-white"
        />
        <button
          type="button"
          onClick={toggleVoice}
          aria-pressed={listening}
          aria-label={listening ? 'Stop voice input' : 'Ask by voice'}
          title={listening ? 'Listening… tap to stop' : 'Ask by voice'}
          className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors ${
            listening
              ? 'bg-[#BE123C] text-white'
              : 'border border-[#DCE4E0] bg-[#F8FAF9] text-[#102019] hover:bg-[#EFF3F1]'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
        </button>
        <button
          type="submit"
          disabled={asking || question.trim().length < 3}
          aria-label="Ask question"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#0D1F18] text-white transition-colors hover:bg-[#17362A] disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>

      {listening && (
        <p className="mt-2 text-xs font-medium text-[#BE123C]" role="status">
          Listening… speak your question clearly.
        </p>
      )}
      {error && (
        <p className="mt-2 text-xs font-medium text-[#BE123C]" role="alert">
          {error}
        </p>
      )}
      {asking && (
        <p className="mt-3 text-xs text-[#546B61]" role="status">
          Checking persisted ball-by-ball records…
        </p>
      )}

      {/* Q&A history */}
      {history.length > 0 && (
        <div className="mt-4 space-y-3 border-t border-[#EBF0ED] pt-3">
          {history.map((item) => (
            <article key={item.id} className="space-y-1">
              <p className="text-xs font-semibold text-[#546B61]">{item.question}</p>
              <p
                className={`text-sm leading-relaxed ${
                  item.response.refused ? 'text-[#6B4A1A]' : 'text-[#102019]'
                }`}
              >
                {item.response.answer}
              </p>
              {item.response.sources.length > 0 && !item.response.refused && (
                <p className="text-[11px] text-[#0F764A]">
                  Verified from: {item.response.sources.join(' · ')}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
