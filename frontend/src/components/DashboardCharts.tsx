import React from 'react';
import type { ActivityData } from '../types';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';

// Crisp, high-contrast custom tooltips ensuring all text is perfectly readable
const CustomAreaTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="bg-white border border-[#ede6db] rounded-xl p-3 shadow-lg text-xs min-w-[140px] pointer-events-none">
      <p className="font-bold text-[#11241a] text-xs pb-1 mb-1.5 border-b border-[#f0ebe1]">{label}</p>
      <div className="space-y-1.5">
        {payload.map((entry: any, index: number) => (
          <div key={`area-tip-${index}`} className="flex items-center justify-between gap-3 text-xs">
            <span className="flex items-center gap-1.5 font-semibold text-[#516358]">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: entry.stroke || entry.color }}
              />
              {entry.name}:
            </span>
            <span className="font-extrabold text-[#11241a]">{entry.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

const CustomPieTooltip = ({ active, payload }: any) => {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0];
  return (
    <div className="bg-white border border-[#ede6db] rounded-xl px-3 py-1.5 shadow-xl text-xs pointer-events-none z-50 whitespace-nowrap">
      <div className="flex items-center gap-2">
        <span
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ backgroundColor: item.payload?.color || item.color }}
        />
        <span className="font-semibold text-[#516358]">{item.name}:</span>
        <span className="font-extrabold text-[#11241a]">{item.value}</span>
      </div>
    </div>
  );
};

export function ActivityChart({ activity }: { activity: ActivityData }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={activity.timeline} margin={{ top: 12, right: 16, left: -12, bottom: 4 }}>
        <defs>
          <linearGradient id="colorCreatedForest" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#0d3824" stopOpacity={0.22} />
            <stop offset="95%" stopColor="#0d3824" stopOpacity={0.01} />
          </linearGradient>
          <linearGradient id="colorMergedGold" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#e5b263" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#e5b263" stopOpacity={0.01} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#f0e9df" vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={(val: string) => {
            if (!val) return '';
            if (val.length === 10 && val.includes('-')) {
              return val.slice(5);
            }
            return val;
          }}
          axisLine={false}
          tickLine={false}
          minTickGap={22}
          tickMargin={8}
          tick={{ fill: '#718076', fontSize: 11, fontWeight: 500 }}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          allowDecimals={false}
          width={36}
          tick={{ fill: '#718076', fontSize: 11 }}
        />
        <Tooltip content={<CustomAreaTooltip />} />
        <Area
          type="monotone"
          dataKey="created"
          name="Created PRs"
          stroke="#0d3824"
          strokeWidth={2.25}
          fillOpacity={1}
          fill="url(#colorCreatedForest)"
          isAnimationActive={false}
          dot={activity.timeline.length <= 12 ? { r: 3, strokeWidth: 2, fill: '#ffffff' } : false}
          activeDot={{ r: 5, strokeWidth: 2, fill: '#ffffff' }}
        />
        <Area
          type="monotone"
          dataKey="merged"
          name="Merged PRs"
          stroke="#e5b263"
          strokeWidth={2.25}
          fillOpacity={1}
          fill="url(#colorMergedGold)"
          isAnimationActive={false}
          dot={activity.timeline.length <= 12 ? { r: 3, strokeWidth: 2, fill: '#ffffff' } : false}
          activeDot={{ r: 5, strokeWidth: 2, fill: '#ffffff' }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function StatusChart({ pieData }: { pieData: Array<{ name: string; value: number; color: string }> }) {
  return (
    <ResponsiveContainer width="100%" height="100%" className="relative z-10">
      <PieChart>
        <Pie isAnimationActive={false}
          data={pieData}
          innerRadius={48}
          outerRadius={70}
          paddingAngle={3}
          dataKey="value"
          stroke="none"
        >
          {pieData.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={entry.color} />
          ))}
        </Pie>
        <Tooltip
          content={<CustomPieTooltip />}
          wrapperStyle={{ zIndex: 50, pointerEvents: 'none' }}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}
