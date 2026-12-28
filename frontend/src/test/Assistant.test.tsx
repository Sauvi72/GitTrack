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
