// Chart colours: two validated slots (teal, amber) against the white card surface.
export const SERIES = ['#00897b', '#d9731a'] as const;

interface TipProps {
  active?: boolean;
  label?: string | number;
  payload?: { name?: string; value?: number | string; color?: string; fill?: string; dataKey?: string | number }[];
  unit?: string;
}

/** Tooltip in the app's text colours; the colour chip carries the series identity. */
export function ChartTooltip({ active, payload, label, unit = '' }: TipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      {label !== undefined ? <div className="chart-tip-title">{label}</div> : null}
      {payload.map((p) => (
        <div key={String(p.dataKey ?? p.name)} className="chart-tip-row">
          <span className="chip" style={{ background: p.color ?? p.fill }} />
          <span>{p.name}</span>
          <strong>
            {typeof p.value === 'number' ? p.value.toLocaleString('ja-JP') : p.value}
            {unit}
          </strong>
        </div>
      ))}
    </div>
  );
}
