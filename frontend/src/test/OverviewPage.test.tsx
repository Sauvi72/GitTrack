import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { OverviewPage } from '../pages/OverviewPage';
import { api, invalidateApiCache } from '../services/api';

vi.mock('../components/DashboardCharts', () => ({
  ActivityChart: () => null,
  StatusChart: () => null,
}));

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => 'test-session' });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  invalidateApiCache();
});

it('shows cards before the leaderboard, deduplicates requests and loads only selected filters', async () => {
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('leaderboard')) return new Promise<Response>(() => {});
    if (url.includes('activity')) return Response.json({ timeline: [], top_repositories: [] });
    return Response.json({ total_students: 1234, total_prs: 4, merged_prs: 1, open_prs: 3, merge_percentage: 25 });
  });
  vi.stubGlobal('fetch', fetcher);
  render(<React.StrictMode><OverviewPage onSelectStudent={vi.fn()} onNavigateTab={vi.fn()} /></React.StrictMode>);
  expect(await screen.findByText('1234')).toBeInTheDocument();
  expect(screen.getByText('Loading rankings…')).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(3);
  const bars = screen.getByRole('button', { name: 'Bar chart' });
  fireEvent.click(bars);
  expect(bars).toHaveAttribute('aria-pressed', 'true');
  expect(fetcher).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByText('Today'));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(6));
  expect(fetcher.mock.calls.slice(3).every(([url]) => url.includes('date_range=today'))).toBe(true);
});

it('queues sync and never serves cached job status', async () => {
  const fetcher = vi.fn(async () => Response.json({ job_id: 1, status: 'pending' }));
  vi.stubGlobal('fetch', fetcher);
  await api.syncStudent(8);
  expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('background=true'), expect.anything());
  await api.getSyncJob(1);
  await api.getSyncJob(1);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
