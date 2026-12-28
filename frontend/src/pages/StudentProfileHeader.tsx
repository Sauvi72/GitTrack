import React from 'react';
import { CalendarDays, Clock, ExternalLink } from 'lucide-react';
import { BranchScene } from '../components/BranchScene';
import type { StudentStatistics } from '../types';

export type Period = { range: string; from?: string; to?: string };
const periods = [
  ['', 'All time'], ['today', 'Today'], ['7d', 'Last 7 days'], ['this_week', 'This week'],
  ['this_month', 'This month'], ['this_year', 'This year'], ['custom', 'Custom'],
];

export function asUtc(value: string) {
  return new Date(/(Z|[+-]\d\d:\d\d)$/i.test(value) ? value : value + 'Z');
}

function moveScene(event: React.PointerEvent<HTMLElement>) {
  if (event.pointerType !== 'mouse' || !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return;
  const panel = event.currentTarget;
  const bounds = panel.getBoundingClientRect();
  panel.style.setProperty('--pan', `${((event.clientX - bounds.left) / bounds.width - 0.5) * 24}px`);
  panel.style.setProperty('--rise', `${((event.clientY - bounds.top) / bounds.height - 0.5) * 10}px`);
}

export function StudentProfileHeader({ stats, period, onPeriod }: {
  stats: StudentStatistics | null; period: Period; onPeriod: (period: Period) => void;
}) {
  const [custom, setCustom] = React.useState(false);
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const invalidDates = Boolean(from && to && from > to);
  const name = stats?.display_name || stats?.github_username;
  const initials = name?.trim().split(/\s+/).slice(0,2).map(part => part[0]).join('').toUpperCase();
  const lastSync = stats?.last_synced_at;
  return (
    <section className="overview-banner profile-banner" onPointerMove={moveScene}
      onPointerLeave={e => { e.currentTarget.style.removeProperty('--pan'); e.currentTarget.style.removeProperty('--rise'); }}>
      <BranchScene/>
      <div className="profile-identity">
        <div className="profile-monogram" aria-hidden>{initials}</div>
        <div className="min-w-0">
          <h2>{name || 'Student profile'}</h2>
          {stats && <a href={stats.profile_url} target="_blank" rel="noopener noreferrer">
            @{stats.github_username} <ExternalLink size={14}/>
          </a>}
        </div>
      </div>
      <div className="profile-freshness">
        <Clock size={14}/>
        {!stats ? '—' : lastSync ? 'Last synced ' + asUtc(lastSync).toLocaleString(undefined, {
          month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
        }) : 'No successful sync yet'}
        {stats?.sync_info?.status === 'PARTIAL' && ' · Partial sync'}
        {stats?.sync_info?.status === 'FAILED' && ' · Latest sync failed'}
      </div>
      <div className="date-switch" role="group" aria-label="Profile period">
        {periods.map(([range, label]) => (
          <button key={range} aria-pressed={period.range === range}
            aria-expanded={range === 'custom' ? custom : undefined}
            onClick={() => {
              if (range === 'custom') { setCustom(!custom); return; }
              setCustom(false);
              if (period.range !== range) onPeriod({range});
            }}>
            {range === 'custom' && <CalendarDays size={13}/>}{label}
          </button>
        ))}
      </div>
      {period.range === 'custom' && !custom && <div className="profile-dates">{period.from || 'Start'} – {period.to || 'Present'}</div>}
      {custom && <form className="profile-dates" onSubmit={e => {
        e.preventDefault();
        if ((!from && !to) || invalidDates) return;
        onPeriod({range: 'custom', from: from || undefined, to: to || undefined});
        setCustom(false);
      }}>
        <label>From <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)}/></label>
        <label>To <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)}/></label>
        <button type="submit" disabled={(!from && !to) || invalidDates}>Apply</button>
        {invalidDates && <span role="alert">Choose an end date on or after the start date.</span>}
      </form>}
    </section>
  );
}
