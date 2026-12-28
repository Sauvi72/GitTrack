import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { invalidateApiCache, SLOW_START_MESSAGE } from '../services/api';

vi.mock('../components/DashboardCharts', () => ({
  ActivityChart: () => null,
  StatusChart: () => null,
}));

const profile = { id: 1, full_name: 'Test Teacher', email: 'test@example.org', is_active: true };
let token: string | null;

beforeEach(() => {
  token = 'stored-session';
  vi.stubGlobal('localStorage', {
    getItem: () => token,
    setItem: (_: string, value: string) => { token = value; },
    removeItem: () => { token = null; },
  });
});

afterEach(() => {
  cleanup();
  invalidateApiCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stalled(_url: string, options: RequestInit) {
  return new Promise<Response>((_, reject) => {
    options.signal?.addEventListener('abort', () => reject(new DOMException('Timeout', 'AbortError')));
  });
}

it('lets a signed-out visitor type immediately and retry a slow sign-in', async () => {
  token = null;
  vi.useFakeTimers();
  const fetcher = vi.fn(stalled);
  vi.stubGlobal('fetch', fetcher);
  render(<React.StrictMode><App /></React.StrictMode>);
  const email = screen.getByRole('textbox');
  fireEvent.change(email, { target: { value: 'test@example.org' } });
  fireEvent.change(screen.getByPlaceholderText('••••••••••••'), { target: { value: 'example' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(5); });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Teacher Overview')).toBeNull();
  fireEvent.click(screen.getByText('Enter Dashboard'));
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(screen.getByText(SLOW_START_MESSAGE)).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(86000); });
  expect(screen.getByRole('alert')).toHaveTextContent('too long');
  expect(email).toHaveValue('test@example.org');
  expect(screen.getByText('Try again')).toBeEnabled();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('renders a private-data-free shell, then verifies the session before loading the chosen range', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/auth/me')) return pending;
    if (url.includes('summary')) return Response.json({ total_students: 1024, merged_prs: 0, open_prs: 0, closed_unmerged_prs: 0 });
    if (url.includes('activity')) return Response.json({ timeline: [], top_repositories: [] });
    return Response.json([]);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<React.StrictMode><App /></React.StrictMode>);
  expect(screen.getByText('Teacher Overview')).toBeInTheDocument();
  expect(screen.getByText('Checking your session…')).toBeInTheDocument();
  expect(screen.queryByText(profile.full_name)).toBeNull();
  expect(screen.getByText('Students').closest('button')).toBeDisabled();
  fireEvent.click(screen.getByText('Today'));
  await act(async () => {});
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => { finish(Response.json(profile)); });
  expect(screen.getByText(profile.full_name)).toBeInTheDocument();
  expect(screen.getByText('1024')).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(4);
  expect(fetcher.mock.calls.slice(1).every(([url]) => url.includes('date_range=today'))).toBe(true);
});

it('keeps the token on timeout, retries, and signs out only on rejection', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn(stalled);
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(screen.getByText(SLOW_START_MESSAGE)).toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(86000); });
  expect(screen.getByRole('alert')).toHaveTextContent('too long');
  expect(token).toBe('stored-session');
  fetcher.mockResolvedValueOnce(Response.json({ detail: 'Expired' }, { status: 401 }));
  await act(async () => { fireEvent.click(screen.getByText('Retry')); });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Enter Dashboard')).toBeInTheDocument();
  expect(token).toBeNull();
});

it('offers a retry when the API is unavailable without signing the user out', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, { status: 503 })));
  render(<App />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t verify');
  expect(screen.getByText('Retry')).toBeEnabled();
  expect(token).toBe('stored-session');
});
