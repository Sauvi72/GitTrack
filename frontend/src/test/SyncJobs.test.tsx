import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSyncJobs } from '../services/useSyncJobs';

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => 'teacher-session' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('replaces legacy GitHub 401 JSON with one actionable message', async () => {
  const detail = 'Sync failed: GitHub API error 401: {"message":"Bad credentials"}';
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ detail }, { status: 500 })));
  const { result } = renderHook(() => useSyncJobs(true));
  await act(async () => { await result.current.start(3); });
  expect(result.current.notice?.error).toBe(true);
  expect(result.current.notice?.text).toContain('sync token');
  expect(result.current.notice?.text).not.toContain('Sync failed');
  expect(result.current.notice?.text).not.toContain('Bad credentials');
});

it('shows a queued credential error and keeps the last successful view', async () => {
  vi.useFakeTimers();
  const detail = 'GitHub rejected the sync token.';
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ job_id: 4, status: 'QUEUED' }))
    .mockResolvedValueOnce(Response.json({ id: 4, student_id: 3, status: 'failed', detail }));
  vi.stubGlobal('fetch', fetcher);
  const { result } = renderHook(() => useSyncJobs(true));
  await act(async () => { await result.current.start(3); });
  expect(result.current.busy(3)).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(result.current.busy(3)).toBe(false);
  expect(result.current.notice).toEqual({ text: detail, error: true });
  expect(result.current.revision).toBe(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
