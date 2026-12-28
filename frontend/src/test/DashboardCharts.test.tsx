import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { StatusChart } from '../components/DashboardCharts';

afterEach(cleanup);

const data = [
  { name: 'Merged', value: 2, color: 'green' },
  { name: 'Open', value: 1, color: 'gold' },
  { name: 'Closed unmerged', value: 0, color: 'gray' },
];

it('lets a teacher select a status and restore the total', () => {
  const { container } = render(<StatusChart pieData={data} />);
  const status = screen.getByRole('button', { name: /Merged/ });
  expect(container.querySelector('.status-ring')).toHaveTextContent('3Total PRs');
  fireEvent.click(status);
  expect(status).toHaveAttribute('aria-pressed', 'true');
  expect(container.querySelector('.status-ring')).toHaveTextContent('66.7%Merged');
  fireEvent.click(status);
  expect(container.querySelector('.status-ring')).toHaveTextContent('3Total PRs');
});

it('handles empty periods without undefined percentages', () => {
  const { container } = render(<StatusChart pieData={data.map(row => ({ ...row, value: 0 }))} />);
  expect(container).not.toHaveTextContent(/NaN|Infinity/);
  expect(container.querySelector('.status-ring')).toHaveTextContent('0Total PRs');
  screen.getAllByRole('button').forEach(button => expect(button).toBeDisabled());
});
