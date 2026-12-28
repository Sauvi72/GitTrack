import { memo, useMemo, useState } from 'react';
import { Activity, Building, ChevronRight, FolderGit2, PieChart } from 'lucide-react';
import type { StudentStatistics } from '../types';
import { StatusChart } from './StatusChart';
import './profile-insights.css';

type Timeline = StudentStatistics['daily_timeline'];
export type Scope = { repository: string } | { organization: string };
const DAY = 86_400_000;
const stamp = (iso: string) => Date.parse(iso + 'T00:00:00Z');
const formatDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// Bucket the complete, sorted UTC timeline, including gaps between active days.
// At most 12 selectable columns regardless of how many PRs the student has.
export function activityBins(days: Timeline) {
  if (!days.length) return [];
  const start = stamp(days[0].date);
  const span = (stamp(days[days.length - 1].date) - start) / DAY + 1;
  const width = Math.ceil(span / 12);
  const bins = Array.from({ length: Math.ceil(span / width) }, (_, index) => {
    const first = start + index * width * DAY;
    const last = start + (Math.min(span, (index + 1) * width) - 1) * DAY;
    return { label: formatDay.format(first) + (last > first ? ' – ' + formatDay.format(last) : ''),
      created: 0, merged: 0, open: 0 };
  });
  for (const day of days) {
    const bin = bins[Math.floor((stamp(day.date) - start) / (width * DAY))];
    bin.created += day.created;
    bin.merged += day.merged;
    bin.open += day.open;
  }
  return bins;
}

const TimelinePlot = memo(function TimelinePlot({ days }: { days: Timeline }) {
  const bins = useMemo(() => activityBins(days), [days]);
  const [selected, setSelected] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  if (!bins.length) return <p className="profile-empty">No pull requests created in this period.</p>;
  const peak = Math.max(...bins.map(b => b.created));
  const active = hovered ?? selected ?? bins.length - 1;
  const item = bins[active];
  return (
    <>
      <div className="plot-caption">
        <span>By creation date · UTC</span>
        <span>{formatDay.format(stamp(days[0].date))}{days.length > 1 && ' – ' + formatDay.format(stamp(days[days.length - 1].date))}</span>
      </div>
      <div className="profile-plot" role="group" aria-label="Pull requests by creation date"
        onPointerLeave={() => setHovered(null)}>
        {bins.map((bin, index) => {
          const closed = bin.created - bin.merged - bin.open;
          return (
            <button type="button" key={bin.label} aria-pressed={selected === index}
              data-highlight={active === index}
              aria-label={`${bin.label}, ${bin.created} created, ${bin.merged} merged, ${bin.open} open, ${closed} closed unmerged`}
              onPointerEnter={e => { if (e.pointerType === 'mouse') setHovered(index); }}
              onFocus={() => setHovered(index)} onBlur={() => setHovered(null)}
              onClick={() => setSelected(index === selected ? null : index)}>
              <span className="pr-column" style={{ height: `${bin.created / peak * 100}%` }}>
                <strong>{bin.created}</strong>
                {[closed, bin.open, bin.merged].map((count, i) => count > 0 &&
                  <span key={i} className={['closed', 'open', 'merged'][i]} style={{ flexGrow: count }}/>)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="plot-readout">
        <strong>{item.label}</strong>
        <span><i className="merged"/>{item.merged} merged</span>
        <span><i className="open"/>{item.open} open</span>
        <span><i className="closed"/>{item.created - item.merged - item.open} unmerged</span>
      </div>
    </>
  );
});

type BreakdownProps = { stats: StudentStatistics; kind: 'repository' | 'organization'; onSelect: (scope: Scope) => void };

function Breakdown({ stats, kind, onSelect }: BreakdownProps) {
  const [byMerged, setByMerged] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const repos = kind === 'repository';
  const title = repos ? 'Repositories' : 'Organizations';
  const rows = useMemo(() => {
    const entries = repos ? stats.repositories.map(r => ({...r, name: r.repository}))
      : stats.organizations.map(o => ({...o, name: o.organization}));
    return entries.sort((a,b) => (byMerged ? b.merged - a.merged : 0) || b.total - a.total || a.name.localeCompare(b.name));
  }, [stats, repos, byMerged]);
  return (
    <section id={kind} tabIndex={-1} className="report-panel profile-breakdown">
      <div className="profile-section-title">
        <h3>{repos ? <FolderGit2/> : <Building/>}{title}</h3>
        <div className="plot-switch" role="group" aria-label={`Sort ${title.toLowerCase()}`}>
          <button aria-pressed={!byMerged} onClick={() => setByMerged(false)}>Total</button>
          <button aria-pressed={byMerged} onClick={() => setByMerged(true)}>Merged</button>
        </div>
      </div>
      {!rows.length && <p className="profile-empty">No contributions in this period.</p>}
      {rows.slice(0, expanded ? rows.length : 5).map(row => {
        // This aggregate has no organization name in the PR API.
        const personal = !repos && row.name === 'Independent / Personal';
        const contents = <>
          <span className="scope-name">{row.name}</span>
          <strong>{row.total} {row.total === 1 ? 'PR' : 'PRs'}</strong>
          <span className="scope-bar" aria-hidden>
            <i className="merged" style={{flexGrow: row.merged}}/>
            <i className="open" style={{flexGrow: row.open}}/>
            <i className="closed" style={{flexGrow: row.closed_unmerged}}/>
          </span>
          <span className="scope-detail">{row.merged} merged · {row.open} open · {row.closed_unmerged} unmerged</span>
          {!personal && <ChevronRight size={15} aria-hidden/>}
        </>;
        return personal ? <div key={row.name} className="scope-row">{contents}</div> : (
          <button key={row.name} className="scope-row"
            onClick={() => onSelect(repos ? {repository: row.name} : {organization: row.name})}>
            {contents}
          </button>
        );
      })}
      {rows.length > 5 && <button className="scope-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show fewer' : `Show all ${rows.length} ${title.toLowerCase()}`}
      </button>}
    </section>
  );
}

export type ProfileInsightsProps = { stats: StudentStatistics | null; onSelect: (scope: Scope) => void };

function ProfileInsights({ stats, onSelect }: ProfileInsightsProps) {
  if (!stats) return null;
  const {daily_timeline: days, total_additions, total_deletions, total_changed_files} = stats;
  return (
    <>
      <div className="report-grid profile-report">
        <section className="report-panel">
          <div className="profile-section-title">
            <h3><Activity/>Contribution activity</h3>
            <strong>{days.length} active {days.length === 1 ? 'day' : 'days'}</strong>
          </div>
          <TimelinePlot days={days} />
          {!!(total_additions || total_deletions || total_changed_files) &&
            <div className="profile-code" title="Totals for pull requests with synced code details">
              Synced changes
              <strong>+{total_additions.toLocaleString()} lines</strong>
              <strong>−{total_deletions.toLocaleString()} lines</strong>
              <span>{total_changed_files.toLocaleString()} file changes</span>
            </div>}
        </section>
        <section className="report-panel">
          <div className="profile-section-title">
            <h3><PieChart/>PR outcomes</h3>
            <strong>{stats.total_prs ? stats.merge_percentage + '% merged' : 'No PRs'}</strong>
          </div>
          <StatusChart pieData={[
            { name: 'Merged', value: stats.merged_prs, color: '#11986e' },
            { name: 'Open', value: stats.open_prs, color: '#f1ad46' },
            { name: 'Closed unmerged', value: stats.closed_unmerged_prs, color: '#aac2bd' },
          ]}/>
          <p className="profile-overall">{stats.prs_currently_open_overall} open across all periods · {stats.prs_merged_in_period} merged during this period</p>
        </section>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Breakdown stats={stats} kind="repository" onSelect={onSelect}/>
        <Breakdown stats={stats} kind="organization" onSelect={onSelect}/>
      </div>
    </>
  );
}

export default memo(ProfileInsights);
