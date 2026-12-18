// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { formatEUR } from '../../utils/format';
import { hybridResidualGap, isHybridSufficient, type SimulationSummary } from './rebalancing.utils';

/** "Injection seule" banner: is the distributed capital enough to reach every target? */
export function SufficiencyBanner({ summary, liquidityNote }: { summary: SimulationSummary; liquidityNote: string }) {
  const { t } = useTranslation();
  const { isFullyRebalanced, totalNeeded, budget, blockingPools, blockingAmount, blockingNames } = summary;
  return (
    <div className={isFullyRebalanced ? 'pt-rb-banner pt-rb-banner--ok' : 'pt-rb-banner pt-rb-banner--warning'}>
      <span className="pt-rb-banner-icon">{isFullyRebalanced ? '✅' : '⚠️'}</span>
      <div className="pt-rb-banner-text">
        {isFullyRebalanced ? (
          <>
            <div><strong className="pt-success">{t('rebalancing.sufficientCapital')}</strong></div>
            <div>{liquidityNote}</div>
          </>
        ) : totalNeeded === null ? (
          <>
            <div>
              <strong className="pt-warning">
                {blockingPools.length > 0
                  ? t('rebalancing.insufficientImpossibleWithCause', { amount: formatEUR(blockingAmount), pools: blockingNames })
                  : t('rebalancing.insufficientImpossible')}
              </strong>
            </div>
            <div className="pt-warning">{t('rebalancing.switchModeHint')}</div>
            <div>{liquidityNote}</div>
          </>
        ) : (
          <>
            <div>
              <strong className="pt-warning">{t('rebalancing.insufficientCapital')}</strong>
              {' '}{t('rebalancing.insufficientDetail', { gap: formatEUR(totalNeeded - budget), available: formatEUR(budget), needed: formatEUR(totalNeeded) })}
            </div>
            <div>{liquidityNote}</div>
          </>
        )}
      </div>
    </div>
  );
}

/** "Hybride" banner: euros still missing after the hybrid trades, past the tolerance, if any. */
export function HybridBanner({ summary, totalAfter, okPct, liquidityNote }: {
  summary: SimulationSummary;
  totalAfter: number;
  okPct: number;
  liquidityNote: string;
}) {
  const { t } = useTranslation();
  const residualGap = hybridResidualGap(summary.pools, totalAfter, okPct);
  const sufficient = isHybridSufficient(residualGap);
  return (
    <div className={sufficient ? 'pt-rb-banner pt-rb-banner--ok' : 'pt-rb-banner pt-rb-banner--warning'}>
      <span className="pt-rb-banner-icon">{sufficient ? '✅' : '⚠️'}</span>
      <div className="pt-rb-banner-text">
        {sufficient ? (
          <>
            <div><strong className="pt-success">{t('rebalancing.hybridSufficient')}</strong></div>
            <div>{liquidityNote}</div>
          </>
        ) : (
          <>
            <div><strong className="pt-warning">{t('rebalancing.hybridPartial', { gap: formatEUR(residualGap) })}</strong></div>
            <div className="pt-warning">{t('rebalancing.hybridPartialHint')}</div>
            <div>{liquidityNote}</div>
          </>
        )}
      </div>
    </div>
  );
}
