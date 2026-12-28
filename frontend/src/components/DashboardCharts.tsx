export { StatusChart } from './StatusChart';
import type { ActivityData } from '../types';
import {
  ComposedChart, Bar,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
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
                style={{ backgroundColor: entry.color }}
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

export function ActivityChart({ activity, bars }: { activity: ActivityData; bars: boolean }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart accessibilityLayer title="Created and merged PRs by creation date" data={activity.timeline} margin={{ top: 12, right: 16, left: 0, bottom: 4 }}>
        <defs>
          <linearGradient id="colorCreatedForest" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#087d59" stopOpacity={0.22} />
            <stop offset="95%" stopColor="#087d59" stopOpacity={0.01} />
          </linearGradient>
          <linearGradient id="colorMergedGold" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#e8a037" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#e8a037" stopOpacity={0.01} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#dee8e4" vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={(val: string) => {
            if (!val) return '';
            if (/^\d{4}-\d{2}(-\d{2})?$/.test(val)) {
              const [year, month, day] = val.split('-');
              const label = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+month - 1];
              return day ? label + ' ' + Number(day) : label + ' ’' + year.slice(-2);
            }
            return val;
          }}
          axisLine={false}
          tickLine={false}
          minTickGap={10}
          tickMargin={8}
          tick={{ fill: '#60746b', fontSize: 11, fontWeight: 500 }}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          allowDecimals={false}
          width={36}
          tick={{ fill: '#60746b', fontSize: 11 }}
        />
        <Tooltip content={<CustomAreaTooltip />} />
        {bars ? <>
          <Bar dataKey="created" name="Created PRs" fill="#087d59" radius={[3,3,0,0]} maxBarSize={32} isAnimationActive={false}/>
          <Bar dataKey="merged" name="Merged PRs" fill="#e8a037" radius={[3,3,0,0]} maxBarSize={32} isAnimationActive={false}/>
        </> : <>
          <Area
            type="monotone"
            dataKey="created"
            name="Created PRs"
            stroke="#087d59"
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
            stroke="#e8a037"
            strokeWidth={2.25}
            fillOpacity={1}
            fill="url(#colorMergedGold)"
            isAnimationActive={false}
            dot={activity.timeline.length <= 12 ? { r: 3, strokeWidth: 2, fill: '#ffffff' } : false}
            activeDot={{ r: 5, strokeWidth: 2, fill: '#ffffff' }}
          />
        </>}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
