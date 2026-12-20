// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatEUR } from '../../utils/format';
import { ui } from '../../theme/uiColors';
import { PERIODS } from '../../utils/periods';

/** A signed percentage, green when positive and red when negative, or a dash when unknown. */
function PctBadge({ value }: { value: number | null }) {
  if (value === null) return <span className="chart-pct-empty">—</span>;
  const color = value >= 0 ? ui.text.success : ui.text.danger;
  return (
    <span style={{ color }}>
      {value >= 0 ? '+' : ''}{value.toFixed(2)} %
    </span>
  );
}

/** One cell per period (1M … MAX): its %, optionally its EUR change, the active scale highlighted. */
export default function PeriodGrid({
  values, timeScale, absValues,
}: {
  values: (number | null)[];
  timeScale: string;
  absValues?: (number | null)[];
}) {
  return (
    <div className="chart-period-grid">
      {PERIODS.map((p, i) => (
        <div key={p} className={timeScale === p ? 'chart-period-cell chart-period-cell--active' : 'chart-period-cell'}>
          <div className="chart-period-label">{p}</div>
          {absValues && (
            <div className="chart-period-abs" style={{ color: absValues[i] === null ? ui.text.subtle : absValues[i]! >= 0 ? ui.text.success : ui.text.danger }}>
              {absValues[i] === null ? '—' : `${absValues[i]! >= 0 ? '+' : ''}${formatEUR(absValues[i]!)}`}
            </div>
          )}
          <div className={timeScale === p ? 'chart-period-pct chart-period-pct--active' : 'chart-period-pct'}>
            <PctBadge value={values[i]} />
          </div>
        </div>
      ))}
    </div>
  );
}
