import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Assistant } from '../components/Assistant';
import { api, invalidateApiCache } from '../services/api';

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => 'teacher-session' });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  invalidateApiCache();
});

async function open() {
  fireEvent.click(screen.getByRole('button', { name: 'Open GitTrack assistant' }));
  return screen.findByRole('textbox', { name: 'Ask a question' });
}

it('loads on demand, links to profiles, and leaves the dashboard cache alone', async () => {
  const select = vi.fn();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json({
      answer: 'Top students', source: 'GitTrack', rows: [{ student_id: 8, label: '@alex', value: '4 PRs' }],
    }));
  vi.stubGlobal('fetch', fetcher);
  render(<Assistant studentId={null} onSelect={select} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  await open();
  expect(fetcher).not.toHaveBeenCalled();
  await api.getStudent(8);
  fireEvent.click(screen.getByText('Who has the most merged PRs this month?'));
  fireEvent.click(await screen.findByText('@alex'));
  expect(select).toHaveBeenCalledWith(8);
  expect(screen.queryByRole('dialog')).toBeNull();
  await api.getStudent(8);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('sends custom questions with the current profile, handles limits and clears the conversation', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ answer: 'Two PRs', rows: [], source: 'Groq' }))
    .mockResolvedValueOnce(Response.json({ detail: 'Usage limit reached' }, { status: 429 }));
  vi.stubGlobal('fetch', fetcher);
  render(<Assistant studentId={9} onSelect={vi.fn()} />);
  const ask = await open();
  function send(value: string) {
    fireEvent.change(ask, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
  }
  send('How many PRs?');
  expect(await screen.findByText('Two PRs')).toBeInTheDocument();
  send('And this week?');
  expect(await screen.findByRole('alert')).toHaveTextContent('Usage limit reached');
  const [url, options] = fetcher.mock.calls[1];
  expect(url).toContain('/api/assistant');
  expect(options.headers.get('Authorization')).toBe('Bearer teacher-session');
  expect(JSON.parse(options.body)).toEqual({ student_id: 9, question: 'And this week?', previous: 'How many PRs?' });
  fireEvent.click(screen.getByRole('button', { name: 'Clear chat' }));
  expect(screen.queryByText('Two PRs')).toBeNull();
  fireEvent.keyDown(ask, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows a linked comparison with a transparent score and source rounds, without vendor labels', async () => {
  const counts = { total: 3, merged: 1, open: 2, closed: 0 };
  const person = {
    ...counts, synced_at: '2026-12-28T08:00:00Z', owners: 1, repositories: 2,
    external_merged: 1, external_closed: 0, merge_rate: 33.3, score: 2.18,
    points: { acceptance: 2, volume: 0.1, reach: 0.08 },
    examples: [{ repo: 'meshery/meshery', number: 17, title: 'Add a test', merged: true }],
  };
  const comparison = {
    students: [
      { ...person, name: 'Alex', username: 'alex', id: 5 },
      { ...person, name: 'Sam', username: 'sam', id: 7, points: null, score: null, merge_rate: null, synced_at: null, total: 0, examples: [] },
    ],
    owners: [{ name: 'meshery', program_years: 2, activity: { 5: { ...counts, credits: [
      { repo: 'meshery/meshery', stars: 6000, credited: 1, points: 0.08 },
    ] } }, programs: {
      gsoc: { '2026': 'meshery' }, lfx: { '2025 Term 2': '2025-term-2-june---august' },
    } }],
    owner_count: 1,
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    answer: 'Student comparison · last 7 days', source: 'Groq', comparison,
    rows: [{ label: 'Old summary', value: '3 created' }],
  })));
  const select = vi.fn();
  render(<Assistant studentId={null} onSelect={select} />);
  const input = await open();
  fireEvent.change(input, { target: { value: 'Alex vs Sam last 7 days' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
  expect(await screen.findByRole('table', { name: 'Contribution comparison' })).toHaveTextContent('2.18 / 5');
  expect(screen.getByText('2 program years')).toBeInTheDocument();
  fireEvent.click(screen.getByText('+0.08 reach'));
  expect(screen.getByText('6,000 stars')).toBeVisible();
  fireEvent.click(screen.getByText('How the score works'));
  expect(screen.getByText(/2.00 acceptance/)).toBeVisible();
  expect(screen.getByRole('table', { name: 'PRs by external owner' })).toHaveTextContent('1 of 3');
  expect(screen.getByRole('table', { name: 'Program participation' })).toHaveTextContent('Outreachy');
  expect(screen.getByText('33.3%')).toBeInTheDocument();
  expect(screen.queryByText(/Groq|120B|Old summary/i)).toBeNull();
  expect(screen.getByText('Small sample')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Review pull requests behind the scores'));
  expect(screen.getByRole('link', { name: /meshery\/meshery#17/ })).toHaveAttribute('href',
    'https://github.com/meshery/meshery/pull/17');
  fireEvent.click(screen.getByRole('button', { name: 'meshery' }));
  expect(screen.getByRole('link', { name: '2026' })).toHaveAttribute('href',
    'https://summerofcode.withgoogle.com/archive/2026/organizations/meshery');
  fireEvent.click(screen.getAllByRole('button', { name: '@alex' })[0]);
  expect(select).toHaveBeenCalledWith(5);
});

it('resolves a shared first name with one click and retains the comparison period', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({
      answer: 'Which Sam?', rows: [], choices: [
        { label: 'Sam Lee', username: 'slee', question: '@slee vs Alex last 7 days' },
        { label: 'Sam Ray', username: 'sray', question: '@sray vs Alex last 7 days' },
      ],
    }))
    .mockResolvedValueOnce(Response.json({ answer: 'Student comparison · last 7 days', rows: [] }));
  vi.stubGlobal('fetch', fetcher);
  render(<Assistant studentId={null} onSelect={vi.fn()} />);
  const input = await open();
  fireEvent.change(input, { target: { value: 'sam vs alex last 7 days' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
  fireEvent.click(await screen.findByRole('button', { name: /Sam Lee/ }));
  expect(await screen.findByText('Student comparison · last 7 days')).toBeInTheDocument();
  expect(JSON.parse(fetcher.mock.calls[1][1].body).question).toBe('@slee vs Alex last 7 days');
});

it('shows the selected profile’s recent pull requests with direct GitHub links', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({
    answer: '1 PR created · today', rows: [
      { label: 'org/project#12', repo: 'org/project', number: 12, value: '@alex · open · Fix a typo' },
    ],
  }));
  vi.stubGlobal('fetch', fetcher);
  render(<Assistant studentId={7} onSelect={vi.fn()} />);
  await open();
  fireEvent.click(screen.getByText('List this student’s PRs today'));
  const link = await screen.findByRole('link', { name: /org\/project#12/ });
  expect(link).toHaveAttribute('href', 'https://github.com/org/project/pull/12');
  expect(JSON.parse(fetcher.mock.calls[0][1].body).student_id).toBe(7);
});
