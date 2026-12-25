import React, { useEffect, useRef, useState } from 'react';
import { Send, ShieldAlert } from 'lucide-react';
import { ApiError } from '../lib/api';
import type { ChatMessage, User } from '../types';

interface ChatPanelProps {
  messages: ChatMessage[];
  user: User | null;
  onSendMessage: (text: string) => Promise<void>;
  onOpenAuth: () => void;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  messages,
  user,
  onSendMessage,
  onOpenAuth,
}) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ text: string; kind: 'moderation' | 'rate' | 'generic' } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const text = draft.trim();
    if (!text) return;

    setError(null);
    setSending(true);
    try {
      await onSendMessage(text);
      setDraft('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError({ text: err.message, kind: 'moderation' });
        } else if (err.status === 429) {
          setError({ text: err.message, kind: 'rate' });
        } else {
          setError({ text: err.message, kind: 'generic' });
        }
      } else {
        setError({ text: 'Unable to send message right now.', kind: 'generic' });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      aria-label="Live fan chat"
      className="flex h-[480px] flex-col rounded-2xl border border-[#DCE4E0] bg-white lg:h-[520px]"
    >
      <div className="flex items-baseline justify-between border-b border-[#EBF0ED] px-4 py-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0D1F18]">Fan Chat</h2>
          <p className="text-xs text-[#546B61]">Moderated · 5 msgs / 10s</p>
        </div>
        <span className="font-mono text-xs text-[#546B61] tabular-nums">
          {messages.length}
        </span>
      </div>

      <div
        className="flex-1 space-y-3 overflow-y-auto px-4 py-3"
        aria-live="polite"
        aria-relevant="additions"
      >
        {messages.length === 0 ? (
          <p className="py-10 text-center text-sm text-[#546B61]">
            No messages yet. Start the match banter.
          </p>
        ) : (
          messages.map((msg) => {
            const isMine = user?.id === msg.userId;
            return (
              <div key={msg.id} className={isMine ? 'text-right' : 'text-left'}>
                <div
                  className={`inline-block max-w-[88%] rounded-xl px-3 py-2 text-left text-sm ${
                    isMine
                      ? 'bg-[#0D1F18] text-white'
                      : 'bg-[#F2F6F4] text-[#102019]'
                  }`}
                >
                  <div
                    className={`mb-0.5 flex items-center gap-1.5 text-[11px] ${
                      isMine ? 'text-white/70' : 'text-[#546B61]'
                    }`}
                  >
                    <span className="font-semibold">
                      {msg.userName}
                      {msg.userRole === 'admin' ? ' · Host' : ''}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatTime(msg.createdAt)}</span>
                  </div>
                  <p className="break-words leading-snug">{msg.text}</p>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <div
          role="alert"
          className={`mx-3 mb-2 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
            error.kind === 'moderation'
              ? 'bg-[#BE123C]/10 text-[#9F1239]'
              : 'bg-amber-50 text-amber-900'
          }`}
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error.text}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="border-t border-[#EBF0ED] p-3">
        {user ? (
          <div className="flex items-center gap-2">
            <label htmlFor="fan-chat-input" className="sr-only">
              Write a chat message
            </label>
            <input
              id="fan-chat-input"
              type="text"
              maxLength={280}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="React to that delivery…"
              className="min-h-[44px] flex-1 rounded-xl border border-[#DCE4E0] bg-[#F8FAF9] px-3 text-sm text-[#102019] placeholder:text-[#6D8279] focus:border-[#0F764A] focus:bg-white"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              aria-label="Send message"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#0F764A] text-white transition-colors hover:bg-[#0C603C] disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="min-h-[44px] w-full rounded-xl border border-[#DCE4E0] bg-[#F8FAF9] px-4 text-sm font-medium text-[#102019] transition-colors hover:bg-[#EFF3F1]"
          >
            Sign in to join fan chat
          </button>
        )}
      </form>
    </section>
  );
};
