import React, { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import {
  ArrowLeft, RefreshCw, ExternalLink, GitPullRequest, GitMerge, AlertCircle, FolderGit2, Building, X,
} from 'lucide-react';
import type { SyncJobs } from '../services/useSyncJobs';
import { api } from '../services/api';
import type { StudentStatistics, PullRequest } from '../types';
import { StatusBadge } from '../components/StatusBadge';
import { MetricCard } from '../components/MetricCard';
import { asUtc, StudentProfileHeader, type Period } from './StudentProfileHeader';
import type { ProfileInsightsProps, Scope } from '../components/ProfileInsights';
import './student-detail.css';

// A stale chunk after deployment should leave the PR history and sync controls usable.
const ProfileInsights = React.lazy<React.ComponentType<ProfileInsightsProps>>(() => import('../components/ProfileInsights').catch(() => ({
  default: () => <div role="alert" className="profile-error">
    Charts couldn’t load. <button onClick={() => window.location.reload()}>Refresh page</button>
  </div>,
})));
type Status = PullRequest['status'] | '';
const statuses: [Status, string][] = [['', 'All'], ['MERGED', 'Merged'], ['OPEN', 'Open'], ['CLOSED_UNMERGED', 'Closed unmerged']];

interface StudentDetailPageProps {
  sync: SyncJobs;
  studentId: number;
  fromOverview?: boolean;
  onBack: () => void;
}

function jump(target: HTMLElement | null) {
  if (!target) return;
  target.focus({preventScroll: true});
  target.scrollIntoView({block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'auto'});
}

export function StudentDetailPage({ studentId, onBack, sync, fromOverview }: StudentDetailPageProps) {
  const [profile, setStats] = useState<StudentStatistics | null>(null);
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.getPullRequests>> | null>(null);
  const [period, setPeriod] = useState<Period>({ range: '' });
  const [scope, setScope] = useState<Scope | undefined>();
  const [statusFilter, setStatusFilter] = useState<Status>('');
  const [page, setPage] = useState(1);
  const [updating, setUpdating] = useState(true);
  const [statsFailed, setStatsFailed] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [retryStats, setRetryStats] = useState(0);
  const [retryHistory, setRetryHistory] = useState(0);
  const [starting, setStarting] = useState(false);
  const history = useRef<HTMLElement>(null);
  const isSyncing = starting || sync.busy(studentId);
  const filters = React.useMemo(() => ({
    date_range: period.range === 'custom' ? undefined : period.range || undefined,
    date_from: period.from, date_to: period.to, filter_by: 'created',
  }), [period]);

  useEffect(() => {
    let current = true;
    setStatsFailed(false);
    setUpdating(true);
    api.getStudentStatistics(studentId, filters).then(data => {
      if (current) setStats(data);
    }).catch(() => { if (current) setStatsFailed(true); })
      .finally(() => { if (current) setUpdating(false); });
    return () => { current = false; };
  }, [studentId, filters, sync.revision, retryStats]);

  useEffect(() => {
    let current = true;
    setHistoryFailed(false);
    setResult(null);
    api.getPullRequests({ student_id: studentId, status: statusFilter || undefined, ...scope, ...filters, page, limit: 50 })
      .then(data => {
        if (!current) return;
        if (page > Math.max(1, data.total_pages)) setPage(Math.max(1, data.total_pages));
        else setResult(data);
      }).catch(() => { if (current) setHistoryFailed(true); });
    return () => { current = false; };
  }, [studentId, scope, statusFilter, filters, page, sync.revision, retryHistory]);

  const viewPRs = useCallback((nextScope?: Scope, status: Status = '') => {
    setPage(1);
    setScope(nextScope);
    setStatusFilter(status);
    jump(history.current);
  }, []);

  const stats = updating || statsFailed ? null : profile;
  const isLoading = !result && !historyFailed;
  const {items: prs = [], total, total_pages: pages = 1} = result ?? {};
  const card = {loading: !stats && !statsFailed};
  const activeScope = scope && ('repository' in scope ? scope.repository : scope.organization);
  return (
    <div className="student-detail space-y-4">
      <div className="profile-actions">
        <button onClick={onBack} aria-label={fromOverview ? 'Back to Overview' : 'Back to Students Directory'}>
          <ArrowLeft size={16}/>{fromOverview ? 'Overview' : 'Students'}
        </button>
        <button className="primary-action" disabled={isSyncing} onClick={async () => {
          setStarting(true);
          try { await sync.start(studentId); } finally { setStarting(false); }
        }}>
          <RefreshCw size={15} className={isSyncing ? 'motion-safe:animate-spin' : ''}/>
          {isSyncing ? 'Syncing…' : 'Sync Now'}
        </button>
      </div>
      <StudentProfileHeader stats={profile} period={period} onPeriod={next => {
        setPage(1); setPeriod(next); setScope(undefined); setStatusFilter('');
      }}/>
      {statsFailed && <div role="alert" className="profile-error">
        Couldn’t load student statistics. <button onClick={() => setRetryStats(n => n+1)}>Retry</button>
      </div>}
      <div className="profile-metrics">
        <MetricCard {...card} title="PRs created" value={stats?.total_prs ?? '—'} icon={<GitPullRequest/>}
          onClick={() => viewPRs()} />
        <MetricCard {...card} title="Merged PRs" value={stats?.merged_prs ?? '—'} icon={<GitMerge/>} color="emerald"
          onClick={() => viewPRs(undefined, 'MERGED')} />
        <MetricCard {...card} title="Open PRs" value={stats?.open_prs ?? '—'} icon={<GitPullRequest/>} color="amber"
          onClick={() => viewPRs(undefined, 'OPEN')} />
        <MetricCard {...card} title="Closed unmerged" value={stats?.closed_unmerged_prs ?? '—'} icon={<AlertCircle/>} color="rose"
          onClick={() => viewPRs(undefined, 'CLOSED_UNMERGED')} />
        <MetricCard {...card} title="Repositories" value={stats?.unique_repositories ?? '—'} icon={<FolderGit2/>} color="blue"
          onClick={stats ? () => jump(document.getElementById('repository')) : undefined} />
        <MetricCard {...card} title="Organizations" value={stats?.unique_organizations ?? '—'} icon={<Building/>} color="purple"
          onClick={stats ? () => jump(document.getElementById('organization')) : undefined} />
      </div>
      <Suspense fallback={stats && <div className="profile-loading" role="status">Loading activity…</div>}>
        <ProfileInsights stats={stats} onSelect={viewPRs}/>
      </Suspense>
      {!stats && !statsFailed && <div className="profile-loading" role="status">Loading statistics…</div>}
      <section className="report-panel profile-history" ref={history} tabIndex={-1} aria-label="Pull request history">
        <div className="profile-section-title">
          <h3><GitPullRequest/>Pull request history {total !== undefined && <small>({total})</small>}</h3>
          <div className="plot-switch" role="group" aria-label="Filter history by status">
            {statuses.map(([status, label]) => (
              <button key={status} aria-pressed={statusFilter === status}
                onClick={() => { setPage(1); setStatusFilter(status); }}>{label}</button>
            ))}
          </div>
        </div>
        {scope && <button className="scope-clear" onClick={() => {setScope(undefined); setPage(1);}}
          aria-label={`Clear filter for ${activeScope}`}>{activeScope} <X size={14}/></button>}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/50 text-xs font-bold text-slate-600 uppercase tracking-wider">
                <th className="py-3.5 px-4">Title & Details</th>
                <th className="py-3.5 px-4">Repository</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4">Code Delta</th>
                <th className="py-3.5 px-4">Created</th>
                <th className="py-3.5 px-4">Merged / Closed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 text-sm">
                    <RefreshCw className="w-5 h-5 motion-safe:animate-spin mx-auto mb-2 text-slate-300" />
                    Loading pull requests…
                  </td>
                </tr>
              ) : historyFailed ? (
                <tr><td colSpan={6} className="profile-error">
                  <span role="alert">Couldn’t load pull requests.</span>{' '}
                  <button onClick={() => setRetryHistory(n => n+1)}>Retry</button>
                </td></tr>
              ) : prs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 text-sm">
                    No pull requests match these filters.
                  </td>
                </tr>
              ) : (
                prs.map((pr) => (
                  <tr key={pr.id} className="pr-entry">
                    <td className="py-3.5 px-4 max-w-sm">
                      <a
                        href={pr.html_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold text-slate-900 hover:text-emerald-700 flex items-center gap-1.5 transition-colors text-sm"
                      >
                        <span className="line-clamp-2">{pr.title}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      </a>
                      <div className="text-xs text-slate-500 mt-1">
                        #{pr.pr_number}
                        {pr.commits > 0 && ` · ${pr.commits} ${pr.commits === 1 ? 'commit' : 'commits'}`}
                        {pr.changed_files > 0 && ` · ${pr.changed_files} ${pr.changed_files === 1 ? 'file' : 'files'}`}
                        {pr.comments + pr.review_comments > 0 && ` · ${pr.comments + pr.review_comments} ${pr.comments + pr.review_comments === 1 ? 'comment' : 'comments'}`}
                        {pr.merged_by && ` • Merged by ${pr.merged_by}`}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-700 truncate max-w-[180px] text-xs">
                      {pr.repository_full_name}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusBadge status={pr.status} size="sm" />
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs">
                      {pr.changed_files || pr.additions || pr.deletions ? <>
                        <span className="text-emerald-700 font-bold">+{pr.additions}</span>{' '}
                        <span className="text-rose-700 font-bold">−{pr.deletions}</span>
                      </> : <span title="No code changes recorded">—</span>}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap text-xs font-medium">
                      {asUtc(pr.created_at_github).toLocaleDateString()}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap text-xs font-medium">
                      {pr.merged_at
                        ? asUtc(pr.merged_at).toLocaleDateString()
                        : pr.closed_at
                          ? asUtc(pr.closed_at).toLocaleDateString()
                          : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-end gap-4 p-4 text-sm">
            <button disabled={isLoading || page === 1} onClick={() => { setPage(page - 1); jump(history.current); }} className="disabled:opacity-40">Previous</button>
            <span>Page {page} of {pages}</span>
            <button disabled={isLoading || page >= pages} onClick={() => { setPage(page + 1); jump(history.current); }} className="disabled:opacity-40">Next</button>
          </div>
        )}
      </section>
    </div>
  );
}
