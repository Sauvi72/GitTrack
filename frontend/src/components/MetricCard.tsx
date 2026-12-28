import React from 'react';

interface MetricCardProps {
  title: string;
  loading?: boolean;
  onClick?: () => void;
  value: string | number;
  subtitle?: string;
  icon: React.ReactNode;
  color?: 'emerald' | 'blue' | 'amber' | 'slate' | 'purple' | 'rose' | 'indigo';
}

// Keep pointer position out of React state so the dashboard never re-renders on hover.
function tilt(event: React.PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== 'mouse' || !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return;
  const card = event.currentTarget;
  const { left, top, width, height } = card.getBoundingClientRect();
  const x = (event.clientX - left) / width;
  const y = (event.clientY - top) / height;
  card.style.setProperty('--pitch', (0.5 - y) * 7 + 'deg');
  card.style.setProperty('--yaw', (x - 0.5) * 7 + 'deg');
  card.style.setProperty('--shine', `${x * 100}% ${y * 100}%`);
}

export function MetricCard({ title, onClick, loading, value, subtitle, icon, color = 'slate' }: MetricCardProps) {
  return (
    <div className="metric-frame" onPointerMove={tilt}>
      <div className="metric-surface">
        {onClick && <button type="button" className="metric-link" aria-label={`View ${title}`} onClick={onClick} />}
        <span className={`metric-icon metric-${color}`} aria-hidden>{icon}</span>
        <span className="metric-title">{title}</span>
        <div className="metric-value" aria-busy={loading}>
          {loading ? (
            <span aria-hidden className="inline-block h-5 w-16 rounded-md bg-[#edf0ea] align-middle motion-safe:animate-pulse" />
          ) : typeof value === 'number' && onClick ? value.toLocaleString('en-US') : value}
        </div>
        {subtitle && <div className="metric-note">{subtitle}</div>}
      </div>
    </div>
  );
}
