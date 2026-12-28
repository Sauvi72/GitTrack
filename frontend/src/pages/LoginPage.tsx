import React, { useState } from 'react';
import { BranchScene } from "../components/BranchScene";
import { ArrowRight, Lock, Mail, AlertCircle, Loader2, Eye, EyeOff } from 'lucide-react';
import { api, ApiError, SLOW_START_MESSAGE } from '../services/api';

import type { Teacher } from '../types';

interface LoginPageProps {
  onLoginStart: () => void;
  onLoginSuccess: (teacher?: Teacher) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginStart, onLoginSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [slow, setSlow] = useState(false);
  React.useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setSlow(true), 4000);
    return () => window.clearTimeout(timer);
  }, [isLoading]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    onLoginStart();
    setSlow(false);
    setIsLoading(true);
    setError(null);

    try {
      const result = await api.login(email.trim(), password);
      onLoginSuccess(result.teacher);
    } catch (err: any) {
      setError(err instanceof ApiError ? err.message : 'Couldn’t reach the server. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="login-shell">
      <section className="login-panel">
        <div className="login-art">
          <div className="brand"><img src="/gittrack.svg" width="42" height="42" alt=""/>GitTrack</div>
          <h1>Follow your class’s<br/>open source work.</h1>
          <BranchScene />
        </div>
        <div className="login-form space-y-6">
          <div>
            <h2 className="text-3xl font-bold tracking-tight">Teacher sign in</h2>
            <p className="mt-2 text-sm text-[#52675d]">Use your GitTrack account to continue.</p>
          </div>

        {error && (
          <div role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {isLoading && slow && <p role="status" className="text-sm text-emerald-800">{SLOW_START_MESSAGE}</p>}
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div>
            <label htmlFor="email" className="block font-semibold text-sm mb-1.5">
              Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                id="email" value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teacher@example.edu"
                autoComplete="email"
                className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="block font-semibold text-sm mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                id="password" value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                autoComplete="current-password"
                className="w-full pl-10 pr-10 py-2.5 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full py-3 primary-action text-sm rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
            {isLoading ? 'Signing In...' : error ? 'Try again' : 'Enter Dashboard'}
            {!isLoading && <ArrowRight size={16} />}
          </button>
        </form>
        </div>
      </section>
    </main>
  );
};
