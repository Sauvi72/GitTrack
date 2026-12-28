import { ReactNode, useRef, useState } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import type { Comparison } from '../services/api';
import './student-comparison.css';

type Person = Comparison['students'][number];
type Owner = Comparison['owners'][number];
const programs = { gsoc: 'GSoC', lfx: 'LFX', outreachy: 'Outreachy' } as const;
type Program = keyof typeof programs;
const keys = Object.keys(programs) as Program[];

function source(key: Program, period: string, ref: string) {
  switch (key) {
    case 'gsoc': return `https://summerofcode.withgoogle.com/archive/${period}/organizations/${ref}`;
    case 'lfx': return `https://github.com/cncf/mentoring/blob/main/programs/README.md#${ref}`;
    case 'outreachy': return `https://www.outreachy.org/alums/${ref}/`;
  }
}

function synced(person: Person) {
  if (!person.synced_at) return 'Never';
  return new Date(person.synced_at).toLocaleString('en-GB',
    { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const metrics: [string, (person: Person) => ReactNode][] = [
  ['PRs created', s => s.total],
  ['Merged', s => s.merged],
  ['Open', s => s.open],
  ['Closed unmerged', s => s.closed],
  ['Merge rate', s => s.merge_rate === null ? '—' : s.merge_rate.toFixed(1) + '%'],
  ['Repositories', s => s.repositories],
  ['External owners', s => s.owners],
  ['External PRs accepted', s => {
    const decided = s.external_merged + s.external_closed;
    return decided ? `${s.external_merged} of ${decided} decided` : 'No decisions';
  }],
  ['Project reach', s => s.points ? (
    <>
      {s.points.reach.toFixed(2)} / 2
      {!!s.missing_stars && <small className="block text-[11px]">Stars missing for {s.missing_stars} {s.missing_stars === 1 ? 'repo' : 'repos'}</small>}
    </>
  ) : '—'],
  ['Contribution score', s => s.score === null ? 'Unrated' : (
    <>
      <strong>{s.score.toFixed(2)} / 5</strong>
      {s.external_merged + s.external_closed < 3 && <small className="block text-[11px]">Small sample</small>}
    </>
  )],
  ['Last sync', synced],
];

function ArchiveRow({ owner }: { owner: Owner }) {
  const [expanded, setExpanded] = useState(false);
  const entries = keys.filter(key => owner.programs[key]);
  return (
    <>
      <tr>
        <th scope="row">
          {entries.length ? (
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              <ChevronRight size={13} className={expanded ? 'rotate-90' : ''} />{owner.name}
            </button>
          ) : owner.name}
        </th>
        {keys.map(key => (
          <td key={key}>{owner.programs[key] ? Object.keys(owner.programs[key]!).length : '—'}</td>
        ))}
      </tr>
      {expanded && (
        <tr className="gt-archive">
          <td colSpan={4}>
            {entries.map(key => (
              <div key={key}>
                <strong>{programs[key]}</strong>
                {Object.entries(owner.programs[key]!).reverse().map(([period, ref]) => (
                  <a href={source(key, period, ref)} target="_blank" rel="noopener noreferrer" key={period}>
                    {period}<ArrowUpRight size={11} />
                  </a>
                ))}
              </div>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}

export function StudentComparison({ data, title, onSelect }: {
  data: Comparison; title: string; onSelect: (id: number) => void;
}) {
  const { students, owners, owner_count } = data;
  const weighted = students.some(s => s.points !== undefined);
  const width = `max(100%, ${104 + 99 * students.length}px)`;
  const headers = students.map(s => (
    <th key={s.id} scope="col">
      <button onClick={() => onSelect(s.id)} title={s.name}>
        @{s.username}<ArrowUpRight size={12} />
      </button>
    </th>
  ));
  const [limit, setLimit] = useState(6);
  const activity = useRef<HTMLHeadingElement>(null);
  const archive = useRef<HTMLHeadingElement>(null);
  const visible = owners.slice(0, limit);
  return (
    <article className="gt-compare">
      <h3>{title}</h3>
      {visible.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 py-2 text-xs">
          <button onClick={() => activity.current?.scrollIntoView({ block: 'start' })}>Organizations ↓</button>
          <button onClick={() => archive.current?.scrollIntoView({ block: 'start' })}>Program history ↓</button>
        </div>
      )}
      <div className="gt-grid" tabIndex={0} role="region" aria-label="Student metrics">
        <table style={{ width }} aria-label="Contribution comparison">
          <thead><tr><th scope="col">Metric</th>{headers}</tr></thead>
          <tbody>
            {metrics.filter(([label]) => weighted || label !== 'Project reach').map(([label, value]) => (
              <tr key={label} className={label === 'Contribution score' ? 'gt-score' : undefined}>
                <th scope="row">{label}</th>
                {students.map(s => <td key={s.id}>{!s.synced_at && !s.total && label !== 'Last sync' ? '—' : value(s)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>PRs grouped by creation date. Status reflects the last sync.</p>
      {weighted && <details>
        <summary>How the score works</summary>
        {students.map(s => s.points && (
          <p key={s.id}><strong>@{s.username}</strong> · {s.points.acceptance.toFixed(2)} acceptance
            {' + '}{s.points.volume.toFixed(2)} volume + {s.points.reach.toFixed(2)} reach</p>
        ))}
        <p><strong>Acceptance · 2 points.</strong> The share of decided external PRs that merged.
          Open PRs and personal repositories are excluded. No decisions means no rating.</p>
        <p><strong>Volume · 1 point.</strong> Each of the first 10 external merges earns 0.10.</p>
        <p><strong>Project reach · 2 points.</strong> The 20 highest-weighted merges earn up to 0.10 each.
          Each distinct program year earns 0.02 per merge. Repository stars earn 0.02 at 100,
          0.04 at 500, 0.06 at 1,000, 0.08 at 5,000 and 0.10 at 10,000.
          Only the higher amount counts for each merge.</p>
        <p>Missing records earn no extra points. Scores can change when star counts refresh.
          Fewer than three decisions is a small sample. Review the linked changes to judge code quality.</p>
      </details>}
      {students.some(s => s.examples?.length) && (
        <details>
          <summary>Review pull requests behind the scores</summary>
          <p>Up to three recent external PRs with a decision per student.</p>
          {students.filter(s => s.examples?.length).map(s => (
            <div key={s.id} className="my-3 text-xs">
              <strong>@{s.username}</strong>
              {s.examples.map(pr => (
                <a key={pr.repo + '#' + pr.number} className="my-1.5 block"
                  href={`https://github.com/${pr.repo.split('/').map(encodeURIComponent).join('/')}/pull/${pr.number}`}
                  target="_blank" rel="noopener noreferrer">
                  {pr.repo}#{pr.number} <ArrowUpRight size={12} className="inline" />
                  <span className="ml-1 font-normal text-[#52685c]">{pr.merged ? 'Merged' : 'Closed unmerged'} · {pr.title}</span>
                </a>
              ))}
            </div>
          ))}
        </details>
      )}

      <h4 ref={activity}>Organizations and repository owners</h4>
      {visible.length ? (
        <>
          <p>Each cell shows merged PRs out of all PRs submitted. Shared owners appear first.</p>
          {weighted && <p>Expand the green points to see which merges earned project reach credit.</p>}
          <div className="gt-grid" tabIndex={0} role="region" aria-label="Owner contributions">
            <table style={{ width }} aria-label="PRs by external owner">
              <thead><tr><th scope="col">Owner</th>{headers}</tr></thead>
              <tbody>
                {visible.map(owner => (
                  <tr key={owner.name}>
                    <th scope="row">
                      <a href={`https://github.com/${encodeURIComponent(owner.name)}`} target="_blank" rel="noopener noreferrer">{owner.name}</a>
                      {!!owner.program_years && <small className="block text-[11px]">{owner.program_years} program {owner.program_years === 1 ? 'year' : 'years'}</small>}
                    </th>
                    {students.map(s => {
                      const counts = owner.activity[s.id];
                      return (
                        <td key={s.id}>
                          {counts ? (
                            <>
                              {counts.merged} of {counts.total}
                              {!!counts.credits?.length && (
                                <details className="gt-credit">
                                  <summary>+{counts.credits.reduce((sum, item) => sum + item.points, 0).toFixed(2)} reach</summary>
                                  {counts.credits.map(c => (
                                    <div key={c.repo}>
                                      <a href={`https://github.com/${c.repo.split('/').map(encodeURIComponent).join('/')}`}
                                        target="_blank" rel="noopener noreferrer">{c.repo}</a>
                                      <div>{c.stars === null ? 'Stars unavailable' : c.stars.toLocaleString('en-US') + ' stars'}</div>
                                      {c.credited} × {(c.points / c.credited).toFixed(2)}
                                    </div>
                                  ))}
                                </details>
                              )}
                              {(counts.open > 0 || counts.closed > 0) && (
                                <small className="block text-[11px] text-[#52685c]">
                                  {[counts.open && `${counts.open} open`, counts.closed && `${counts.closed} unmerged`].filter(Boolean).join(' · ')}
                                </small>
                              )}
                            </>
                          ) : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h4 ref={archive}>Program history <span>2022–2026</span></h4>
          <p>GSoC years, CNCF LFX terms and Outreachy cohorts. Expand an owner for source links.</p>
          <div className="gt-grid gt-programs">
            <table aria-label="Program participation">
              <thead><tr><th scope="col">Owner</th>{keys.map(key => <th scope="col" key={key}>{programs[key]}</th>)}</tr></thead>
              <tbody>{visible.map(owner => <ArchiveRow key={owner.name} owner={owner} />)}</tbody>
            </table>
          </div>
          <p>A dash means no verified match in the indexed records. Each calendar year counts once across all programs.</p>
          {visible.length < owner_count && (
            <p>Showing {visible.length} of {owner_count} owners.{' '}
              {limit < owners.length && <button onClick={() => setLimit(owners.length)}>Show {owners.length}</button>}
            </p>
          )}
        </>
      ) : <p>No PRs to external owners in this period.</p>}
    </article>
  );
}
