// SPDX-License-Identifier: AGPL-3.0-or-later
/** Legend of the pool cards' allocation bars: what each colour means on the configured
 *  tolerance thresholds, and the target marker. */
import { useTranslation } from 'react-i18next';
import type { SeverityLevel } from './rebalancing.utils';
import { SEVERITY_BAR_COLOR } from './severityColors';

const LEVELS: SeverityLevel[] = ['ok', 'warning', 'danger'];

interface Props {
  okPct: number;
  warningPct: number;
}

export default function SeverityLegend({ okPct, warningPct }: Props) {
  const { t } = useTranslation();
  return (
    <div className="pt-rb-legend" role="note" aria-label={t('rebalancing.legend.title')}>
      {LEVELS.map(level => (
        <span key={level} className="pt-rb-legend-item">
          <span className="pt-rb-legend-swatch" style={{ background: SEVERITY_BAR_COLOR[level] }} />
          {t(`rebalancing.legend.${level}`, { ok: okPct, warning: warningPct })}
        </span>
      ))}
      <span className="pt-rb-legend-item">
        <span className="pt-rb-legend-marker" />
        {t('rebalancing.legend.target')}
      </span>
      <span className="pt-rb-legend-hint">{t('rebalancing.legend.thresholdsHint')}</span>
    </div>
  );
}
