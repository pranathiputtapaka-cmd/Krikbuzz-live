import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../lib/api';
import type { User } from '../types';

type AuthMode = 'login' | 'signup' | 'claim-admin';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (token: string, user: User) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ open, onClose, onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [canClaimAdmin, setCanClaimAdmin] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    api
      .getAdminStatus()
      .then((s) => setCanClaimAdmin(!s.hasAdmin && !s.envConfigured))
      .catch(() => setCanClaimAdmin(false));
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result =
        mode === 'login'
          ? await api.login(email, password)
          : mode === 'signup'
            ? await api.signup(email, password, name)
            : await api.claimAdmin(email, password, name || 'Match Admin');
      onAuthenticated(result.token, result.user);
      setName('');
      setEmail('');
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#DCE4E0] bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="auth-modal-title" className="font-display text-2xl font-bold text-[#0D1F18]">
              {mode === 'login'
                ? 'Sign in to Krikbuzz Live'
                : mode === 'signup'
                  ? 'Create a fan account'
                  : 'Claim initial admin access'}
            </h2>
            <p className="mt-0.5 text-xs text-[#546B61]">
              {mode === 'claim-admin'
                ? 'One-time setup to unlock ball simulation controls.'
                : 'Predict overs, climb the leaderboard, and join live fan chat.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#546B61] hover:bg-[#F2F6F4] hover:text-[#0D1F18]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Mode switch tabs */}
        <div className="mt-4 flex gap-1 rounded-lg bg-[#EFF3F1] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`min-h-[38px] flex-1 rounded-md text-xs font-medium transition-colors ${
              mode === 'login' ? 'bg-white text-[#0D1F18] shadow-xs' : 'text-[#546B61]'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`min-h-[38px] flex-1 rounded-md text-xs font-medium transition-colors ${
              mode === 'signup' ? 'bg-white text-[#0D1F18] shadow-xs' : 'text-[#546B61]'
            }`}
          >
            Sign up
          </button>
          {canClaimAdmin && (
            <button
              type="button"
              onClick={() => {
                setMode('claim-admin');
                setError(null);
              }}
              className={`min-h-[38px] flex-1 rounded-md text-xs font-medium transition-colors ${
                mode === 'claim-admin' ? 'bg-white text-[#0D1F18] shadow-xs' : 'text-[#546B61]'
              }`}
            >
              Setup admin
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {(mode === 'signup' || mode === 'claim-admin') && (
            <div>
              <label htmlFor="auth-name" className="mb-1 block text-xs font-medium text-[#33483F]">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={mode === 'claim-admin' ? 'Match Admin' : 'Your name'}
                className="min-h-[44px] w-full rounded-xl border border-[#DCE4E0] bg-[#F8FAF9] px-3 text-sm text-[#102019] focus:border-[#0F764A] focus:bg-white"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="mb-1 block text-xs font-medium text-[#33483F]">
              Email address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
              className="min-h-[44px] w-full rounded-xl border border-[#DCE4E0] bg-[#F8FAF9] px-3 text-sm text-[#102019] focus:border-[#0F764A] focus:bg-white"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1 block text-xs font-medium text-[#33483F]">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="min-h-[44px] w-full rounded-xl border border-[#DCE4E0] bg-[#F8FAF9] px-3 text-sm text-[#102019] focus:border-[#0F764A] focus:bg-white"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs font-medium text-[#BE123C]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-1 min-h-[46px] w-full rounded-xl bg-[#0F764A] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#0C603C] disabled:opacity-60"
          >
            {submitting
              ? 'Please wait…'
              : mode === 'login'
                ? 'Sign in'
                : mode === 'signup'
                  ? 'Create account'
                  : 'Create admin account'}
          </button>
        </form>
      </div>
    </div>
  );
};
