// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatPct2 } from '../../utils/format';
import { PERIODS } from '../../utils/periods';
import PvCell from '../../components/PvCell';

/** A signed percentage coloured by its sign, or a dash when unknown. */
function PctBadge({ value }: { value: number | null }) {
  if (value === null) return <span className="chart-pct-empty">—</span>;
  return <PvCell val={value} format={(v) => formatPct2(v, true)} />;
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
          {absValues && (absValues[i] === null
            ? <div className="chart-period-abs chart-pct-empty">—</div>
            : <PvCell val={absValues[i]!} as="div" className="chart-period-abs" />)}
          <div className={timeScale === p ? 'chart-period-pct chart-period-pct--active' : 'chart-period-pct'}>
            <PctBadge value={values[i]} />
          </div>
        </div>
      ))}
    </div>
  );
}
