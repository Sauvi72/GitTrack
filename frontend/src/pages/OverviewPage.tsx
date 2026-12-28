import React, { useEffect, useState } from 'react';
import {
  Users,
  GitPullRequest,
  GitMerge,
  Percent,
  Code2,
  Trophy,
  BarChart2,
  PieChart as PieIcon,
  ExternalLink,
  ArrowRight,
  User,
} from 'lucide-react';
import { api } from '../services/api';
import { DashboardCards, LeaderboardEntry, ActivityData } from '../types';
import { MetricCard } from '../components/MetricCard';

interface OverviewPageProps {
  onSelectStudent: (id: number) => void;
  active?: boolean;
  checking?: boolean;
  revision?: number;
  onNavigateTab: (tab: string) => void;
}

const ActivityChart = React.lazy(() => import('../components/DashboardCharts').then(m => ({ default: m.ActivityChart })));
const StatusChart = React.lazy(() => import('../components/DashboardCharts').then(m => ({ default: m.StatusChart })));

function ListPlaceholder({ label }: { label: string }) {
  return (
    <div className="space-y-5 py-2 motion-safe:animate-pulse">
      <span className="sr-only">{label}</span>
      {[65, 50, 60, 42].map(width => (
        <div key={width} className="flex items-center gap-3" aria-hidden>
          <div className="h-7 w-7 rounded-full bg-[#edf0ea]" />
          <div className="h-3 rounded bg-[#edf0ea]" style={{ width: width + '%' }} />
          <div className="ml-auto h-3 w-10 rounded bg-[#edf0ea]" />
        </div>
      ))}
    </div>
  );
}

export const OverviewPage: React.FC<OverviewPageProps> = ({ onSelectStudent, onNavigateTab, active = true, checking = false, revision }) => {
  const [summary, setSummary] = useState<DashboardCards | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[] | null>(null);
  const [activity, setActivity] = useState<ActivityData | null>(null);
  const [dateRange, setDateRange] = useState<string>('');
  const [failures, setFailures] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!active || checking) return;
    let current = true;
    // Load the chart library in parallel with the data, after sign-in.
    void import('../components/DashboardCharts').catch(() => undefined);
    setFailures([]);
    setSummary(null);
    setLeaderboard(null);
    setActivity(null);
    const load = <T,>(section: string, result: Promise<T>, show: (value: T) => void) => {
      result.then(value => {
        if (current) show(value);
      }).catch(() => {
        if (current) setFailures(previous => [...previous, section]);
      });
    };
    const range = dateRange || undefined;
    load('summary', api.getDashboardSummary(range), setSummary);
    load('leaderboard', api.getLeaderboard(4, 'merged', range), setLeaderboard);
    load('activity', api.getActivity(undefined, range), setActivity);
    return () => { current = false; };
  }, [active, checking, dateRange, retry, revision]);

  const loadingCards = !summary && !failures.includes('summary');
  const loadingActivity = !activity && !failures.includes('activity');
  const rangeLabel =
    dateRange === 'today'
      ? 'Today'
      : dateRange === 'this_week'
      ? 'This Week'
      : dateRange === 'this_month'
      ? 'This Month'
      : dateRange === 'this_year'
      ? 'This Year'
      : 'All Time';

  const pieData = summary
    ? [
        { name: 'Merged', value: summary.merged_prs, color: '#10b981' },
        { name: 'Open', value: summary.open_prs, color: '#0d3824' },
        { name: 'Closed Unmerged', value: summary.closed_unmerged_prs, color: '#cbd5e1' },
      ].filter((d) => d.value > 0)
    : [];

  return (
    <div className="space-y-6">
      {/* Top Banner & Date Filter */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="border-l-4 border-[#0d3824] pl-3.5 py-0.5">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-[#09261a] tracking-tight">Teacher Overview</h2>
          <p className="text-xs sm:text-sm text-[#4a5a50] font-medium mt-0.5">
            Contributions from the latest GitHub sync.
          </p>
        </div>

        {/* Date Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 bg-white p-1 rounded-2xl border border-[#ede6db] shadow-xs text-sm font-semibold text-[#516358]">
          {[
            { id: 'today', label: 'Today' },
            { id: 'this_week', label: 'This Week' },
            { id: 'this_month', label: 'This Month' },
            { id: 'this_year', label: 'This Year' },
            { id: '', label: 'All Time' },
          ].map((pill) => (
            <button
              key={pill.id}
              onClick={() => setDateRange(pill.id)}
              className={`px-3.5 py-1.5 rounded-xl transition-all ${
                dateRange === pill.id
                  ? 'bg-[#fceddb] text-[#11241a] font-bold shadow-xs'
                  : 'hover:text-[#11241a] hover:bg-[#faf6ee]'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {failures.length > 0 && (
        <div role="alert" className="text-sm text-rose-800">
          Couldn’t load {failures.join(', ')}.{' '}
          <button className="underline" onClick={() => setRetry(n => n + 1)}>Retry</button>
        </div>
      )}
      {/* KPI Cards Row (5 Cards exactly as in sample) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <MetricCard
          loading={loadingCards}
          title="TOTAL STUDENTS"
          value={summary?.total_students ?? '—'}
          icon={<Users className="w-5 h-5 text-[#1e613b]" />}
          subtitle="Monitored in class"
          color="slate"
        />
        <MetricCard
          loading={loadingCards}
          title="TOTAL PRS"
          value={summary?.total_prs ?? '—'}
          icon={<GitPullRequest className="w-5 h-5 text-[#b87320]" />}
          subtitle="Authored across scopes"
          color="blue"
        />
        <MetricCard
          loading={loadingCards}
          title="MERGED PRS"
          value={summary?.merged_prs ?? '—'}
          icon={<GitMerge className="w-5 h-5 text-[#1e613b]" />}
          subtitle="Accepted into upstream"
          color="emerald"
        />
        <MetricCard
          loading={loadingCards}
          title="OPEN PRS"
          value={summary?.open_prs ?? '—'}
          icon={<Code2 className="w-5 h-5 text-[#b87320]" />}
          subtitle="Pending maintainer review"
          color="amber"
        />
        <MetricCard
          loading={loadingCards}
          title="MERGE RATIO"
          value={summary ? `${summary.merge_percentage}%` : '—'}
          icon={<Percent className="w-5 h-5 text-[#1e613b]" />}
          subtitle="Outcome distribution"
          color="purple"
        />
      </div>

      {/* Middle Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Timeline Area Chart */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-[#ede6db] p-6 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-xl bg-[#eaf4ed] text-[#1e613b]">
                <BarChart2 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-[#11241a] text-base leading-tight">PR Activity ({rangeLabel})</h3>
                <p className="text-xs text-[#516358] font-medium leading-tight mt-0.5">PRs by creation date and how many have merged</p>
              </div>
            </div>
            <div className="flex items-center gap-4 text-sm font-semibold text-[#516358]">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0d3824]" />
                Created
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#e5b263]" />
                Merged
              </span>
            </div>
          </div>

          <div className="h-64 w-full">
            {loadingActivity ? (
              <div aria-label="Loading activity" role="status" className="flex h-full flex-col justify-evenly motion-safe:animate-pulse">
                {[1, 2, 3, 4, 5].map(i => (
                  <div key={i} className="flex items-center gap-3">
                    <div className="h-3 w-6 rounded bg-[#edf0ea]" />
                    <div className="h-px flex-1 bg-[#edf0ea]" />
                  </div>
                ))}
                <div className="ml-9 flex justify-between">
                  {[1, 2, 3, 4, 5, 6].map(i => <div key={i} className="h-3 w-[10%] rounded bg-[#edf0ea]" />)}
                </div>
              </div>
            ) : activity?.timeline && activity.timeline.length > 0 ? (
              <React.Suspense fallback={<span className="text-xs text-slate-500">Loading chart…</span>}>
                <ActivityChart activity={activity} />
              </React.Suspense>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#718076]">
                {activity ? 'No activity records in this time window.' : 'Activity unavailable'}
              </div>
            )}
          </div>
        </div>

        {/* Status Distribution Donut Chart */}
        <div className="bg-white rounded-2xl border border-[#ede6db] p-6 shadow-xs flex flex-col justify-between">
          <div className="flex items-center gap-2.5 mb-2">
            <div className="p-1.5 rounded-xl bg-[#eaf4ed] text-[#1e613b]">
              <PieIcon className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-[#11241a] text-base leading-tight">Status Distribution</h3>
              <p className="text-xs text-[#516358] font-medium leading-tight mt-0.5">Breakdown of student PR outcomes</p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 py-2">
            {/* Donut Chart with Centered Metric */}
            <div className="w-44 h-44 relative flex items-center justify-center shrink-0">
              {/* Centered Total / Open Count placed at base layer (z-0) */}
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-0">
                <span className="text-2xl font-extrabold text-[#11241a] leading-tight">
                  {summary?.total_prs ?? '—'}
                </span>
                <span className="text-xs text-[#516358] font-bold leading-tight">
                  Total PRs
                </span>
              </div>

              {loadingCards ? (
                <div aria-hidden className="h-36 w-36 rounded-full border-[22px] border-[#edf0ea] motion-safe:animate-pulse" />
              ) : pieData.length > 0 ? (
                <React.Suspense fallback={null}>
                  <StatusChart pieData={pieData} />
                </React.Suspense>
              ) : (
                <div className="w-32 h-32 rounded-full border-8 border-[#0d3824] flex items-center justify-center" />
              )}
            </div>

            {/* Right Legend */}
            <div className="space-y-2.5 text-sm font-semibold text-[#516358] flex-1">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#10b981]" />
                  <span className="font-semibold text-[#11241a]">Merged</span>
                </span>
                <span className="font-extrabold text-[#11241a]">{summary?.merged_prs ?? '—'}</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#0d3824]" />
                  <span className="font-semibold text-[#11241a]">Open</span>
                </span>
                <span className="font-extrabold text-[#11241a]">{summary?.open_prs ?? '—'}</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#cbd5e1]" />
                  <span className="font-semibold text-[#11241a]">Closed Unmerged</span>
                </span>
                <span className="font-extrabold text-[#11241a]">{summary?.closed_unmerged_prs ?? '—'}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Grid: Leaderboard & Top Repositories */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Top Contributing Students */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-[#ede6db] p-6 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-xl bg-[#fdf3e5] text-[#b87320]">
                <Trophy className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-[#11241a] text-base leading-tight">Top Contributing Students</h3>
                <p className="text-xs text-[#516358] font-medium leading-tight mt-0.5">Ranked by verified merged pull requests ({rangeLabel})</p>
              </div>
            </div>
            <button
              disabled={checking}
              onClick={() => onNavigateTab('students')}
              className="text-sm font-bold text-[#11241a] hover:text-[#0d3824] flex items-center gap-1 transition-colors"
            >
              View all <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3">
            {!leaderboard && !failures.includes('leaderboard') ? (
              <ListPlaceholder label="Loading rankings…" />
            ) : !leaderboard ? (
              <div className="py-8 text-center text-sm text-[#718076]">Leaderboard unavailable</div>
            ) : leaderboard.length === 0 ? (
              <div className="py-8 text-center text-sm text-[#718076]">
                No students recorded yet. Add students in the Students tab to track contributions.
              </div>
            ) : (
              leaderboard.map((student, idx) => {
                // Ratio of merged PRs to total PRs raised by this student
                const mergeRatio =
                  student.total_prs > 0
                    ? Math.min(100, Math.round((student.merged_prs / student.total_prs) * 100))
                    : 0;
                return (
                  <div
                    key={student.student_id}
                    onClick={() => onSelectStudent(student.student_id)}
                    className="flex items-center justify-between gap-4 p-2.5 rounded-xl hover:bg-[#faf6ee] cursor-pointer transition-colors"
                  >
                    {/* Rank & Student Info */}
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-7 h-7 rounded-full bg-[#fceddb] text-[#b87320] font-extrabold text-sm flex items-center justify-center shrink-0">
                        {idx + 1}
                      </div>
                      <div className="w-9 h-9 rounded-full bg-slate-100 border border-slate-200 text-slate-800 font-bold text-sm flex items-center justify-center shrink-0">
                        {student.github_username.charAt(0).toUpperCase()}
                      </div>
                      <div className="truncate">
                        <div className="font-bold text-sm text-[#11241a] truncate">
                          {student.display_name || student.github_username}
                        </div>
                        <div className="text-xs text-[#516358] font-mono flex items-center gap-1">
                          @{student.github_username}
                          <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                        </div>
                      </div>
                    </div>

                    {/* Progress Bar & Merged Count */}
                    <div className="flex items-center gap-4 shrink-0">
                      <div
                        className="w-24 sm:w-44 bg-[#ede6db] h-2.5 rounded-full overflow-hidden hidden sm:block"
                        title={`${student.merged_prs} of ${student.total_prs} PRs merged (${mergeRatio}%)`}
                      >
                        <div
                          className="bg-[#0d3824] h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${student.merged_prs > 0 ? Math.max(mergeRatio, 5) : 0}%`,
                          }}
                        />
                      </div>
                      <div
                        className="font-extrabold text-sm text-[#11241a] min-w-[75px] text-right"
                        title={`${student.merged_prs} merged out of ${student.total_prs} total PRs (${mergeRatio}%)`}
                      >
                        {student.merged_prs} merged
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Top Repositories */}
        <div className="bg-white rounded-2xl border border-[#ede6db] p-6 shadow-xs">
          <div className="flex items-center gap-2.5 mb-4">
            <div className="p-1.5 rounded-xl bg-[#fdf3e5] text-[#b87320]">
              <Code2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-[#11241a] text-base leading-tight">Top Repositories</h3>
              <p className="text-xs text-[#516358] font-medium leading-tight mt-0.5">Where students contributed code ({rangeLabel})</p>
            </div>
          </div>

          <div className="space-y-3">
            {loadingActivity ? (
              <ListPlaceholder label="Loading repositories…" />
            ) : activity?.top_repositories && activity.top_repositories.length > 0 ? (
              activity.top_repositories.slice(0, 5).map((repo) => (
                <div key={repo.repository} className="flex items-center justify-between text-sm py-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <User className="w-4 h-4 text-[#718076] shrink-0" />
                    <span className="font-semibold text-[#11241a] truncate font-mono max-w-[190px]">
                      {repo.repository}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </div>
                  <span className="text-[#11241a] font-extrabold shrink-0">{repo.total_prs} PRs</span>
                </div>
              ))
            ) : (
              <div className="text-sm text-[#718076] py-6 text-center">
                {activity ? 'No repositories recorded yet.' : 'Repositories unavailable'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
