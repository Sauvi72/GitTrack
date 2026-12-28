import React, { useEffect, useState } from 'react';
import {
  Users,
  GitPullRequest,
  GitMerge,
  Percent,
  Code2,
  GitPullRequestArrow,
  ChartSpline,
  BookOpen,
  Trophy,
  BarChart2,
  PieChart as PieIcon,
  ExternalLink,
  ArrowRight,
} from 'lucide-react';
import { api } from '../services/api';
import { DashboardCards, LeaderboardEntry, ActivityData } from '../types';
import { BranchScene } from '../components/BranchScene';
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
  const [bars, setBars] = useState(false);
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

  const pieData = [
    { name: 'Merged', value: summary?.merged_prs ?? 0, color: '#11986e' },
    { name: 'Open', value: summary?.open_prs ?? 0, color: '#f1ad46' },
    { name: 'Closed unmerged', value: summary?.closed_unmerged_prs ?? 0, color: '#aac2bd' },
  ];

  return (
    <div className="overview">
      <section className="overview-banner">
        <BranchScene />
        <h2>Teacher Overview</h2>
        <p>Contributions from the latest GitHub sync.</p>
        <div className="date-switch" role="group" aria-label="Reporting period">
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
              aria-pressed={dateRange === pill.id}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </section>

      {failures.length > 0 && (
        <div role="alert" className="text-sm text-rose-800">
          Couldn’t load {failures.join(', ')}.{' '}
          <button className="underline" onClick={() => setRetry(n => n + 1)}>Retry</button>
        </div>
      )}
      <div className="metrics-grid">
        <MetricCard loading={loadingCards} title="Total students" value={summary?.total_students ?? '—'}
          icon={<Users />} color="slate" />
        <MetricCard loading={loadingCards} title="Total PRs" value={summary?.total_prs ?? '—'}
          icon={<GitPullRequest />} color="blue" />
        <MetricCard loading={loadingCards} title="Merged PRs" value={summary?.merged_prs ?? '—'}
          icon={<GitMerge />} color="emerald" />
        <MetricCard loading={loadingCards} title="Open PRs" value={summary?.open_prs ?? '—'}
          icon={<GitPullRequestArrow />} color="amber" />
        <MetricCard loading={loadingCards} title="Merge ratio" value={summary ? `${summary.merge_percentage}%` : '—'}
          icon={<Percent />} color="purple" />
      </div>

      <div className="report-grid">
        <section className="report-panel">
          <div className="flex items-center justify-between gap-2">
            <h3 title="PRs grouped by creation date, including how many have since merged"><ChartSpline/>PR activity</h3>
            <div className="plot-switch" role="group" aria-label="Activity chart type">
              <button aria-label="Line chart" title="Line chart" aria-pressed={!bars} onClick={() => setBars(false)}><ChartSpline size={16}/></button>
              <button aria-label="Bar chart" title="Bar chart" aria-pressed={bars} onClick={() => setBars(true)}><BarChart2 size={16}/></button>
            </div>
          </div>
          <div className="flex items-center gap-4 text-xs text-[#53695f] mt-2 mb-3 font-medium">
            <span className="flex items-center gap-1.5"><i className="plot-key bg-[#087d59]"/>Created</span>
            <span className="flex items-center gap-1.5"><i className="plot-key bg-[#e8a037]"/>Merged</span>
            <span className="ml-auto">{rangeLabel}</span>
          </div>
          <div className="h-[220px] w-full">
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
                <ActivityChart activity={activity} bars={bars} />
              </React.Suspense>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[#718076]">
                {activity ? 'No activity records in this time window.' : 'Activity unavailable'}
              </div>
            )}
          </div>
        </section>
        <section className="report-panel">
          <h3><PieIcon/>PR status</h3>
          {summary ? (
            <React.Suspense fallback={null}>
              <StatusChart key={dateRange} pieData={pieData} />
            </React.Suspense>
          ) : loadingCards ? (
            <div aria-hidden className="m-auto my-10 h-36 w-36 rounded-full border-[22px] border-[#edf0ea] motion-safe:animate-pulse" />
          ) : <p className="text-sm text-center py-12">Status unavailable</p>}
        </section>
      </div>

      <div className="report-grid">
        <section className="report-panel">
          <div className="flex items-center justify-between mb-3 gap-3">
            <h3><Trophy/>Top contributors</h3>
            <button disabled={checking} onClick={() => onNavigateTab('students')}
              className="text-sm font-semibold text-[#087957] hover:underline flex items-center gap-1">
              View all <ArrowRight size={15}/>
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
                  <button
                    key={student.student_id}
                    onClick={() => onSelectStudent(student.student_id)}
                    className="contributor"
                  >
                    {/* Rank & Student Info */}
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="rank">
                        {idx + 1}
                      </div>
                      <div className="student-initial">
                        {(student.display_name || student.github_username).charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 text-left">
                        <div className="font-bold text-sm text-[#11241a] truncate">
                          {student.display_name || student.github_username}
                        </div>
                        <div className="text-xs text-[#516358] truncate">
                          @{student.github_username}
                        </div>
                      </div>
                    </div>

                    {/* Progress Bar & Merged Count */}
                    <div className="flex items-center gap-4 shrink-0">
                      <div
                        className="w-24 sm:w-44 bg-[#e7efec] h-2 rounded-full overflow-hidden hidden sm:block"
                        title={`${student.merged_prs} of ${student.total_prs} PRs merged (${mergeRatio}%)`}
                      >
                        <div
                          className="bg-[#13916a] h-full rounded-full"
                          style={{
                            width: `${mergeRatio}%`,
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
                  </button>
                );
              })
            )}
          </div>
        </section>
        <section className="report-panel">
          <h3 className="mb-4"><BookOpen/>Top repositories</h3>
          <div className="space-y-3">
            {loadingActivity ? (
              <ListPlaceholder label="Loading repositories…" />
            ) : activity?.top_repositories && activity.top_repositories.length > 0 ? (
              activity.top_repositories.slice(0, 5).map((repo) => (
                <a key={repo.repository} className="repo-link"
                  href={`https://github.com/${repo.repository.split('/').map(encodeURIComponent).join('/')}`}
                  target="_blank" rel="noopener noreferrer">
                  <div className="flex items-center gap-2 min-w-0">
                    <Code2 className="w-4 h-4 text-[#407c65] shrink-0" />
                    <span className="font-semibold text-[#11241a] truncate text-[13px]">
                      {repo.repository}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </div>
                  <span className="text-[#11241a] font-extrabold shrink-0">{repo.total_prs} {repo.total_prs === 1 ? 'PR' : 'PRs'}</span>
                </a>
              ))
            ) : (
              <div className="text-sm text-[#718076] py-6 text-center">
                {activity ? 'No repositories recorded yet.' : 'Repositories unavailable'}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
