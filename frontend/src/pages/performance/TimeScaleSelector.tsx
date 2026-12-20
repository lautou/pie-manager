// SPDX-License-Identifier: AGPL-3.0-or-later
import { PERIODS, type Period } from '../../utils/periods';

/** The preset row (1M … MAX) shared by both charts, the active preset highlighted. */
export default function TimeScaleSelector({ timeScale, onSelect }: {
  timeScale: Period;
  onSelect: (scale: Period) => void;
}) {
  return (
    <div className="chart-period-row">
      {PERIODS.map((s) => (
        <button key={s} onClick={() => onSelect(s)} className={timeScale === s ? 'chart-period-btn chart-period-btn--active' : 'chart-period-btn'}>
          {s}
        </button>
      ))}
    </div>
  );
}
