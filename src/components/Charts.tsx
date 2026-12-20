import { useState } from 'react';
import { formatCurrency, formatSignedCurrency } from '../utils/formatters.ts';

interface GrowthPoint {
  date: string;
  investedAmount: number;
  marketValue: number;
  totalPnl?: number;
}

export function GrowthLineChart({
  data,
  currency = 'INR',
  height = 240,
}: {
  data: GrowthPoint[];
  currency?: string;
  height?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!data.length) {
    return (
      <div className="flex h-56 items-center justify-center text-sm text-slate-500">
        No historical portfolio snapshots recorded yet.
      </div>
    );
  }

  const width = 680;
  const padL = 64;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allVals = data.flatMap((d) => [d.marketValue, d.investedAmount]);
  const minVal = Math.min(...allVals) * 0.985;
  const maxVal = Math.max(...allVals) * 1.015;
  const span = Math.max(1, maxVal - minVal);

  const getX = (i: number) =>
    data.length === 1 ? padL + plotW / 2 : padL + (i / (data.length - 1)) * plotW;
  const getY = (val: number) => padT + plotH - ((val - minVal) / span) * plotH;

  const marketPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(d.marketValue).toFixed(1)}`)
    .join(' ');

  const investedPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(d.investedAmount).toFixed(1)}`)
    .join(' ');

  const areaPath = `${marketPath} L ${getX(data.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${getX(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  const active = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];
  const activeIdx = hoverIdx !== null ? hoverIdx : data.length - 1;

  const yTicks = [0, 0.33, 0.66, 1].map((t) => minVal + t * span);

  return (
    <div className="w-full">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <span className="h-0.5 w-3.5 bg-indigo-600" />
            Portfolio Value
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-500">
            <span className="h-0.5 w-3.5 border-t border-dashed border-slate-400" />
            Invested Capital
          </span>
        </div>
        <div className="font-mono-num flex items-center gap-3 text-slate-700">
          <span>{active.date}</span>
          <span aria-hidden="true">·</span>
          <span className="font-semibold text-slate-900">
            {formatCurrency(active.marketValue, currency)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-slate-500">
            Cost {formatCurrency(active.investedAmount, currency)}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible select-none"
        role="img"
        aria-label="Portfolio valuation growth chart"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="equipulseAreaGrad" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#4F46E5" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#4F46E5" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {yTicks.map((tick, idx) => {
          const y = getY(tick);
          return (
            <g key={idx}>
              <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="#E2E8F0" strokeWidth="1" />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 text-[10px]"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {formatCurrency(tick, currency, true)}
              </text>
            </g>
          );
        })}

        <path d={areaPath} fill="url(#equipulseAreaGrad)" />
        <path
          d={investedPath}
          fill="none"
          stroke="#94A3B8"
          strokeWidth="1.5"
          strokeDasharray="4 4"
        />
        <path d={marketPath} fill="none" stroke="#4F46E5" strokeWidth="2.2" strokeLinecap="round" />

        <line
          x1={getX(activeIdx)}
          x2={getX(activeIdx)}
          y1={padT}
          y2={padT + plotH}
          stroke="#CBD5E1"
          strokeDasharray="3 3"
        />
        <circle
          cx={getX(activeIdx)}
          cy={getY(active.marketValue)}
          r="4"
          fill="#4F46E5"
          stroke="#FFFFFF"
          strokeWidth="2"
        />

        {data.map((_, i) => {
          const sliceW = plotW / Math.max(1, data.length);
          return (
            <rect
              key={i}
              x={Math.max(padL, getX(i) - sliceW / 2)}
              y={padT}
              width={sliceW}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
            />
          );
        })}

        {[0, Math.floor((data.length - 1) / 2), data.length - 1]
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .map((idx) => (
            <text
              key={idx}
              x={getX(idx)}
              y={height - 6}
              textAnchor={idx === 0 ? 'start' : idx === data.length - 1 ? 'end' : 'middle'}
              className="fill-slate-400 text-[10px]"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {data[idx].date.slice(5)}
            </text>
          ))}
      </svg>
    </div>
  );
}

export function PnlBarChart({
  data,
  currency = 'INR',
  height = 210,
}: {
  data: Array<{ label: string; value: number }>;
  currency?: string;
  height?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!data.length) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-slate-500">
        No P&amp;L history recorded for this horizon.
      </div>
    );
  }

  const width = 560;
  const padL = 62;
  const padR = 12;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const vals = data.map((d) => d.value);
  const maxAbs = Math.max(1, ...vals.map((v) => Math.abs(v)));
  const minV = Math.min(0, ...vals);
  const maxV = Math.max(0, ...vals);
  const span = Math.max(maxAbs * 0.2, maxV - minV);

  const zeroY = padT + (maxV / span) * plotH;
  const stepW = plotW / data.length;
  const barW = Math.min(28, Math.max(8, stepW * 0.58));

  const active = hoverIdx !== null ? data[hoverIdx] : data[data.length - 1];

  return (
    <div className="w-full">
      <div className="mb-2 flex items-center justify-between text-xs text-slate-600">
        <span>Hover bars for session P&amp;L</span>
        <span
          className={`font-mono-num font-semibold ${
            active.value >= 0 ? 'text-emerald-700' : 'text-red-600'
          }`}
        >
          {active.label}: {formatSignedCurrency(active.value, currency)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible select-none"
        role="img"
        aria-label="Profit and loss bar chart"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <line x1={padL} x2={width - padR} y1={zeroY} y2={zeroY} stroke="#94A3B8" strokeWidth="1" />
        <text
          x={padL - 8}
          y={padT + 8}
          textAnchor="end"
          className="fill-slate-400 text-[10px]"
          style={{ fontFamily: 'var(--font-mono)' }}
        >
          {formatCurrency(maxV, currency, true)}
        </text>
        <text
          x={padL - 8}
          y={padT + plotH}
          textAnchor="end"
          className="fill-slate-400 text-[10px]"
          style={{ fontFamily: 'var(--font-mono)' }}
        >
          {formatCurrency(minV, currency, true)}
        </text>

        {data.map((d, i) => {
          const x = padL + i * stepW + (stepW - barW) / 2;
          const barH = Math.max(2, (Math.abs(d.value) / span) * plotH);
          const y = d.value >= 0 ? zeroY - barH : zeroY;
          const fill = d.value >= 0 ? '#16A34A' : '#DC2626';
          const showLabel = data.length <= 8 || i % Math.ceil(data.length / 6) === 0 || i === data.length - 1;

          return (
            <g key={d.label + i} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx="3"
                fill={fill}
                opacity={hoverIdx === null || hoverIdx === i ? 0.92 : 0.45}
              />
              {showLabel && (
                <text
                  x={x + barW / 2}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-slate-400 text-[10px]"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const SECTOR_COLORS = ['#4F46E5', '#0EA5E9', '#16A34A', '#D97706', '#6366F1', '#64748B'];

export function DistributionChart({
  items,
  currency = 'INR',
}: {
  items: Array<{ label: string; value: number; sharePct: number }>;
  currency?: string;
}) {
  if (!items.length) {
    return (
      <div className="flex h-44 items-center justify-center text-sm text-slate-500">
        No active positions to distribute.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex h-3 w-full overflow-hidden rounded-md bg-slate-100">
        {items.map((item, idx) => (
          <div
            key={item.label}
            style={{
              width: `${Math.max(2, item.sharePct)}%`,
              backgroundColor: SECTOR_COLORS[idx % SECTOR_COLORS.length],
            }}
            title={`${item.label}: ${item.sharePct.toFixed(1)}%`}
          />
        ))}
      </div>

      <div className="divide-y divide-slate-100">
        {items.map((item, idx) => (
          <div key={item.label} className="flex items-center justify-between py-2 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-xs"
                style={{ backgroundColor: SECTOR_COLORS[idx % SECTOR_COLORS.length] }}
              />
              <span className="font-medium text-slate-800">{item.label}</span>
            </div>
            <div className="font-mono-num flex items-center gap-3 text-slate-600">
              <span>{formatCurrency(item.value, currency)}</span>
              <span className="w-12 text-right font-semibold text-slate-900">
                {item.sharePct.toFixed(1)}%
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function StockComparisonBars({
  items,
  currency = 'INR',
}: {
  items: Array<{ label: string; invested: number; current: number }>;
  currency?: string;
}) {
  if (!items.length) {
    return (
      <div className="flex h-44 items-center justify-center text-sm text-slate-500">
        Add investments to compare cost basis versus market value.
      </div>
    );
  }

  const maxVal = Math.max(1, ...items.flatMap((i) => [i.invested, i.current]));

  return (
    <div className="space-y-3.5">
      <div className="flex items-center gap-4 text-xs text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-slate-300" />
          Cost Basis
        </span>
        <span className="inline-flex items-center gap-1.5 text-slate-700">
          <span className="h-2.5 w-2.5 rounded-xs bg-indigo-600" />
          Current Market Value
        </span>
      </div>

      {items.map((item) => {
        const invPct = (item.invested / maxVal) * 100;
        const curPct = (item.current / maxVal) * 100;
        const isGain = item.current >= item.invested;
        return (
          <div key={item.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono-num font-semibold text-slate-900">{item.label}</span>
              <span className="font-mono-num text-slate-600">
                {formatCurrency(item.invested, currency)} /{' '}
                <span className={isGain ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>
                  {formatCurrency(item.current, currency)}
                </span>
              </span>
            </div>
            <div className="space-y-1">
              <div className="h-1.5 w-full rounded-sm bg-slate-100">
                <div className="h-1.5 rounded-sm bg-slate-300" style={{ width: `${invPct}%` }} />
              </div>
              <div className="h-1.5 w-full rounded-sm bg-slate-100">
                <div
                  className={`h-1.5 rounded-sm ${isGain ? 'bg-indigo-600' : 'bg-red-500'}`}
                  style={{ width: `${curPct}%` }}
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
