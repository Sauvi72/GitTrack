import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StudentDetailPage } from '../pages/StudentDetailPage';
import { activityBins } from '../components/ProfileInsights';
import { invalidateApiCache } from '../services/api';

const sync = {
  revision: 0, start: vi.fn(), busy: () => false, refresh: vi.fn(),
  track: vi.fn(), notice: null, dismiss: vi.fn(),
};
const stats = {
  github_username: 'sample', display_name: 'Sample Student', total_prs: 4, merged_prs: 2,
  closed_unmerged_prs: 1, open_prs: 1, merge_percentage: 50, unique_repositories: 2, unique_organizations: 1,
  prs_currently_open_overall: 1, prs_merged_in_period: 2,
  repositories: [
    { repository: 'sample/project', total: 1, merged: 0, open: 1, closed_unmerged: 0 },
    { repository: 'team/core', total: 3, merged: 2, open: 0, closed_unmerged: 1 },
  ],
  organizations: [{ organization: 'team', total: 3, merged: 2, open: 0, closed_unmerged: 1 }],
  daily_timeline: [
    { date: '2026-02-01', created: 1, merged: 0, open: 1 },
    { date: '2026-02-03', created: 3, merged: 2, open: 0 },
  ],
};

function setup() {
  const fetcher = vi.fn(async (url: string) => Response.json(url.includes('/statistics') ? stats : {
    items: [], total: 0, total_pages: 1,
  }));
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('localStorage', { getItem: () => 'profile-test' });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  render(<StudentDetailPage studentId={7} onBack={vi.fn()} sync={sync}/>);
  return fetcher;
}
afterEach(() => {
  cleanup();
  invalidateApiCache();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

it('keeps gaps, bounds large time spans and preserves totals', () => {
  expect(activityBins([])).toEqual([]);
  expect(activityBins(stats.daily_timeline).map(b => b.created)).toEqual([1, 0, 3]);
  const bins = activityBins([...stats.daily_timeline, {date:'2026-12-18', created:6, merged:3, open:2}]);
  expect(bins.length).toBeLessThanOrEqual(12);
  expect(bins.reduce((n,b) => n + b.created, 0)).toBe(10);
  expect(bins.reduce((n,b) => n + b.merged, 0)).toBe(5);
  expect(bins.reduce((n,b) => n + b.open, 0)).toBe(3);
});

it('explores cached data locally and scopes history without reloading profile stats', async () => {
  const fetcher = setup();
  const plot = await screen.findByRole('group', {name:'Pull requests by creation date'});
  const bin = within(plot).getAllByRole('button')[0];
  fireEvent.click(bin);
  expect(bin).toHaveAttribute('aria-pressed','true');
  const sort = screen.getByRole('group', {name:'Sort repositories'});
  fireEvent.click(within(sort).getByText('Merged'));
  expect(fetcher).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', {name:/team\/core/}));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
  expect(fetcher.mock.calls[2][0]).toContain('repository=team%2Fcore');
  fireEvent.click(screen.getByRole('button', {name:'View Merged PRs'}));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
  const url = fetcher.mock.calls[3][0];
  expect(url).toContain('status=MERGED');
  expect(url).not.toContain('repository=');
  expect(fetcher.mock.calls.filter(([path]) => path.includes('/statistics'))).toHaveLength(1);
});

it('waits for a valid custom range and applies it to both requests together', async () => {
  const fetcher = setup();
  await screen.findByText('Sample Student');
  fireEvent.click(screen.getByRole('button', {name:'Custom'}));
  fireEvent.change(screen.getByLabelText('From'), {target:{value:'2026-02-10'}});
  fireEvent.change(screen.getByLabelText('To'), {target:{value:'2026-02-01'}});
  expect(screen.getByRole('button', {name:'Apply'})).toBeDisabled();
  expect(fetcher).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByLabelText('To'), {target:{value:'2026-02-15'}});
  fireEvent.click(screen.getByRole('button', {name:'Apply'}));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
  for (const [url] of fetcher.mock.calls.slice(2)) {
    expect(url).toContain('date_from=2026-02-10');
    expect(url).toContain('date_to=2026-02-15');
  }
});
