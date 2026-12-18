// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@patternfly/react-core';
import { formatEUR } from '../../utils/format';
import { STRATEGY_COLORS } from '../../theme/chartPalette';
import { ui } from '../../theme/uiColors';
import {
  barPosition, formatGapPct, poolSimulationView, severityLabelKey,
  type RebalMode, type SeverityLevel,
} from './rebalancing.utils';
import type { RebalancingPoolResult } from '../../types';

const SEVERITY_BAR_COLOR: Record<SeverityLevel, string> = { ok: ui.status.success, warning: ui.status.warning, danger: ui.status.danger };
const SEVERITY_TEXT_COLOR: Record<SeverityLevel, string> = { ok: ui.text.success, warning: ui.text.warning, danger: ui.text.danger };

interface AllocationBarRowProps {
  label: string;
  variant: 'before' | 'after';
  pct: number;
  targetPct: number;
  level: SeverityLevel;
  gap: number;
  gapLabel: string;
}

/** One Actuel/Après row of the card's bar grid: label, bar with target marker, %, gap. */
function AllocationBarRow({ label, variant, pct, targetPct, level, gap, gapLabel }: AllocationBarRowProps) {
  return (
    <>
      <span className="pt-rb-bar-label">{label}</span>
      {/* scale: 1.5 × targetPct; a pool without a target (Legacy) is full or empty, see barPosition */}
      <div className="pt-rb-track">
        <div className={`pt-rb-fill pt-rb-fill--${variant}`} style={{
          background: SEVERITY_BAR_COLOR[level],
          width: `${barPosition(pct, targetPct)}%` }} />
        <div className="pt-rb-marker"
          style={{ left: `${barPosition(targetPct, targetPct)}%` }} />
      </div>
      <span className="pt-bold" style={{ color: SEVERITY_TEXT_COLOR[level] }}>
        {pct.toFixed(1)}%
      </span>
      <span className="pt-rb-gap" style={{ color: SEVERITY_TEXT_COLOR[level] }}>
        {gapLabel} : <strong>{formatGapPct(gap)}%</strong>
      </span>
    </>
  );
}

interface PoolSimulationCardProps {
  pool: RebalancingPoolResult;
  mode: RebalMode;
  afterTotal: number;
  showFees: boolean;
  toleranceOkPct: number;
  toleranceWarningPct: number;
}

/** One pool of the simulation grid: action (or severity label), target, before/after bars. */
export default function PoolSimulationCard({
  pool: p, mode, afterTotal, showFees, toleranceOkPct, toleranceWarningPct,
}: PoolSimulationCardProps) {
  const { t } = useTranslation();
  const {
    amount, fee, net, afterValue, afterPct, targetPct, currentPct,
    isSell, gapBefore, gapAfter, levelBefore, levelAfter,
  } = poolSimulationView(p, mode, afterTotal, toleranceOkPct, toleranceWarningPct);
  // Self-explanatory label text — severity only, no over/under direction (a pool with no
  // action could be overweight or under-funded; that distinction still surfaces via
  // underweightTooltip below, just not in the label itself).
  const severityLabelText = t(`rebalancing.${severityLabelKey(levelBefore)}`, { ok: toleranceOkPct, warning: toleranceWarningPct });

  return (
    <div className="pt-rb-pool"
      style={{ borderLeft: `4px solid ${p.strategy === 'Offensive' ? STRATEGY_COLORS.offensive : STRATEGY_COLORS.defensive}` }}>
      <div className="pt-rb-pool-head">
        <div>
          <strong>{p.name}</strong>
          <span className={p.strategy === 'Offensive'
            ? 'pt-rb-strategy pt-rb-strategy--offensive'
            : 'pt-rb-strategy pt-rb-strategy--defensive'}>
            {p.strategy}
          </span>
        </div>
        <div className="pt-text-right">
          {Math.abs(amount) > 0.01 ? (
            <div className="pt-text-right">
              <span className="pt-rb-action" style={{ color: isSell ? ui.text.danger : ui.text.success }}>
                {isSell ? `🔴 ${t('rebalancing.actions.sell')} ` : `🟢 ${t('rebalancing.actions.buy')} `}
                <strong>{formatEUR(Math.abs(amount))}</strong>
              </span>
              {showFees && fee > 0 && (
                <div className="pt-rb-fees">
                  {t('rebalancing.fees')} <strong className="pt-warning">{formatEUR(fee)}</strong>
                  {' '}— {t('rebalancing.net')} <strong>{formatEUR(Math.abs(net))}</strong>
                </div>
              )}
            </div>
          ) : levelBefore !== 'ok' && gapBefore < 0 ? (
            <Tooltip content={t('rebalancing.underweightTooltip')}>
              <span className="pt-rb-severity pt-rb-severity--help" style={{ color: SEVERITY_TEXT_COLOR[levelBefore] }}>
                {severityLabelText}
              </span>
            </Tooltip>
          ) : (
            <span className="pt-rb-severity" style={{ color: SEVERITY_TEXT_COLOR[levelBefore] }}>{severityLabelText}</span>
          )}
        </div>
      </div>

      {/* Target label, shown once above both bars since it's shared by Actuel/Après */}
      <div className="pt-rb-target">
        {t('common.target')} : {targetPct.toFixed(1)}%
      </div>

      {/* Before / After bars, each with its own inline gap label */}
      <div className="pt-rb-bars">
        <AllocationBarRow label={t('common.current')} variant="before" pct={currentPct}
          targetPct={targetPct} level={levelBefore} gap={gapBefore} gapLabel={t('rebalancing.gapCurrent')} />
        <AllocationBarRow label={t('rebalancing.after')} variant="after" pct={afterPct}
          targetPct={targetPct} level={levelAfter} gap={gapAfter} gapLabel={t('rebalancing.gapTarget')} />
      </div>

      <div className="pt-rb-values">
        {formatEUR(p.current_value)} → {formatEUR(afterValue)}
      </div>
    </div>
  );
}
