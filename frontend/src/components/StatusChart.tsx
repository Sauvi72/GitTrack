import { useState } from 'react';

export function StatusChart({ pieData }: { pieData: Array<{ name: string; value: number; color: string }> }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const active = hovered ?? selected;
  const total = pieData.reduce((sum, entry) => sum + entry.value, 0);
  const portion = (value: number) => total ? 100 * value / total : 0;
  const current = active === null ? null : pieData[active];
  let offset = 0;

  return (
    <div className="status-chart">
      <div className="status-ring" aria-hidden="true">
        <svg viewBox="0 0 164 164" fill="none" strokeWidth="22" onPointerLeave={() => setHovered(null)}>
          {!total && <circle cx="82" cy="82" r="65" stroke="#e8efed" />}
          {pieData.map(({ name, value, color }, index) => {
            const start = offset;
            const share = portion(value);
            offset += share;
            if (!value) return null;
            const gap = total === value ? 0 : Math.min(0.7, share / 5);
            return (
              <circle key={name} cx="82" cy="82" r="65" stroke={color} transform="rotate(-90 82 82)"
                pathLength="100" strokeDasharray={`${share - gap} 100`} strokeDashoffset={-start - gap / 2}
                strokeWidth={active === index ? 27 : 22} opacity={current && index !== active ? 0.38 : 1}
                onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(index); }}
                onClick={() => setSelected(selected === index ? null : index)}
              />
            );
          })}
        </svg>
        <div><strong>{current ? portion(current.value).toFixed(1) + '%' : total.toLocaleString('en-US')}</strong>
          {current?.name ?? 'Total PRs'}</div>
      </div>
      <div className="status-keys">
        {pieData.map(({ name, color, value }, index) => (
          <button key={name} aria-pressed={index === selected} disabled={!total}
            onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(index); }}
            onPointerLeave={() => setHovered(null)}
            onClick={() => setSelected(selected === index ? null : index)}>
            <i className="plot-key" style={{ backgroundColor: color }} />{name}
            <strong>{value.toLocaleString('en-US')}</strong>
            <span>{total ? portion(value).toFixed(1) + '%' : '—'}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
