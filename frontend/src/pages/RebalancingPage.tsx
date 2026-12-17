// SPDX-License-Identifier: AGPL-3.0-or-later
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Card, CardBody, CardTitle,
  PageSection, PageSectionVariants,
  Title,
  ToggleGroup, ToggleGroupItem,
  Tooltip,
} from '@patternfly/react-core';
import { useState, useRef, useEffect } from 'react';
import { formatEUR } from '../utils/format';
import { parseNumericInput } from '../utils/numericInput';
import { useDashboard, useSystemSetting, simulateRebalancing } from '../api/queries';
import SyncBadge from '../components/SyncBadge';
import { renderLoadingState, renderErrorState } from '../components/QueryStateGuard';
import { STRATEGY_COLORS } from '../theme/chartPalette';
import { ui } from '../theme/uiColors';
import './portfolio.css';

const DEFAULT_TOLERANCE_OK_PCT = 1;
const DEFAULT_TOLERANCE_WARNING_PCT = 2;
const SEVERITY_BAR_COLOR = { ok: ui.status.success, warning: ui.status.warning, danger: ui.status.danger } as const;
const SEVERITY_TEXT_COLOR = { ok: ui.text.success, warning: ui.text.warning, danger: ui.text.danger } as const;

type SeverityLevel = keyof typeof SEVERITY_BAR_COLOR;

function severityLevel(gapPct: number, okPct: number, warningPct: number): SeverityLevel {
  const abs = Math.abs(gapPct);
  if (abs < okPct) return 'ok';
  if (abs < warningPct) return 'warning';
  return 'danger';
}

export default function RebalancingPage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();

  const [rebalMode, setRebalMode] = useState<'contribution' | 'hybrid' | 'hard'>('contribution');
  const [injection, setInjection] = useState(0);
  const [commissionPct, setCommissionPct] = useState(0);
  const [commissionMin, setCommissionMin] = useState(0);
  const [rebalData, setRebalData] = useState<any>(null);
  const [rebalLoading, setRebalLoading] = useState(false);
  const rebalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const {
    data: dashboard,
    isLoading: dashLoading,
    isError: dashError,
  } = useDashboard(portfolioId!);

  const { data: toleranceOkSetting } = useSystemSetting('rebalancing.tolerance_ok_pct');
  const { data: toleranceWarningSetting } = useSystemSetting('rebalancing.tolerance_warning_pct');
  const toleranceOkPct = parseFloat(toleranceOkSetting?.value ?? '') || DEFAULT_TOLERANCE_OK_PCT;
  const toleranceWarningPct = parseFloat(toleranceWarningSetting?.value ?? '') || DEFAULT_TOLERANCE_WARNING_PCT;

  const fetchRebalancing = async (inj: number, commPct: number, commMin: number) => {
    setRebalLoading(true);
    try {
      setRebalData(await simulateRebalancing({
        portfolio_id: Number(portfolioId),
        external_injection: inj,
        commission_pct: commPct,
        commission_min: commMin,
      }));
    } catch { /* ignore */ } finally { setRebalLoading(false); }
  };

  const handleInjectionChange = (val: number) => {
    setInjection(val);
    if (rebalTimerRef.current) clearTimeout(rebalTimerRef.current);
    rebalTimerRef.current = setTimeout(() => fetchRebalancing(val, commissionPct, commissionMin), 600);
  };

  // Automatically trigger the "Cash only" simulation as soon as the dashboard is loaded
  useEffect(() => {
    if (dashboard) {
      fetchRebalancing(injection, commissionPct, commissionMin);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dashboard?.total_eur]);

  const handleCommissionChange = (commPct: number, commMin: number) => {
    setCommissionPct(commPct);
    setCommissionMin(commMin);
    if (rebalData !== null) {
      if (rebalTimerRef.current) clearTimeout(rebalTimerRef.current);
      rebalTimerRef.current = setTimeout(() => fetchRebalancing(injection, commPct, commMin), 600);
    }
  };

  useEffect(() => {
    return () => {
      if (rebalTimerRef.current) clearTimeout(rebalTimerRef.current);
    };
  }, []);

  if (dashLoading) return renderLoadingState(t('rebalancing.loadingSimulator'));
  if (dashError || !dashboard) return renderErrorState(t('error.loadingRebalancing'));

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <div className="pt-header">
        <Title headingLevel="h1" size="xl">{t('rebalancing.title')}</Title>
        <SyncBadge />
      </div>

      <Card className="pt-rb-card">
        <CardTitle>
          <div className="pt-rb-title-row">
            <span>{t('rebalancing.simulator')}</span>
            <ToggleGroup aria-label={t('rebalancing.modeAria')}>
              <ToggleGroupItem text={t('rebalancing.modes.contribution')} isSelected={rebalMode === 'contribution'}
                onChange={() => setRebalMode('contribution')} />
              <ToggleGroupItem text={t('rebalancing.modes.hybrid')} isSelected={rebalMode === 'hybrid'}
                onChange={() => setRebalMode('hybrid')} />
              <ToggleGroupItem text={t('rebalancing.modes.hard')} isSelected={rebalMode === 'hard'}
                onChange={() => setRebalMode('hard')} />
            </ToggleGroup>
          </div>
        </CardTitle>
        <CardBody>
          {/* Strategy description */}
          <div className={rebalMode === 'contribution'
            ? 'pt-rb-mode-desc pt-rb-mode-desc--contribution'
            : 'pt-rb-mode-desc pt-rb-mode-desc--selling'}>
            {rebalMode === 'contribution'
              ? t('rebalancing.modeDesc.contribution')
              : rebalMode === 'hybrid'
              ? t('rebalancing.modeDesc.hybrid')
              : t('rebalancing.modeDesc.hard')}
          </div>

          {/* Capital input + presets — hidden for Hard Rebalancing (no injection) */}
          {rebalMode !== 'hard' && (
          <div className="pt-rb-capital-row">
            <div className="pt-rb-field">
              <span className="pt-rb-field-label">{t('rebalancing.capitalToInject')}</span>
              <div className="pt-rb-inline">
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={injection}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => handleInjectionChange(parseNumericInput(e.target.value))}
                  className="pt-rb-injection-input"
                />
                <span className="pt-rb-hint">{t('rebalancing.plusLiquidity', { amount: formatEUR(dashboard?.liquidity_eur ?? 0) })}</span>
              </div>
            </div>
            <div className="pt-rb-presets">
              {[0, 1000, 5000, 10000, 20000, 50000].map(v => (
                <button key={v} onClick={() => handleInjectionChange(v)}
                  className={injection === v ? 'pt-rb-preset pt-rb-preset--selected' : 'pt-rb-preset'}>
                  {v === 0 ? t('rebalancing.cashOnly') : `+${v / 1000}k€`}
                </button>
              ))}
            </div>
            {rebalLoading && <span className="pt-rb-hint">{t('rebalancing.calculating')}</span>}
          </div>
          )}
          {rebalMode === 'hard' && rebalLoading && (
            <div className="pt-mb-1">
              <span className="pt-rb-hint">{t('rebalancing.calculating')}</span>
            </div>
          )}

          {/* Commission inputs */}
          <details className="pt-mb-1">
            <summary className="pt-rb-summary">
              {t('rebalancing.brokerage')}
            </summary>
            <div className="pt-rb-commission-row">
              <div className="pt-rb-field">
                <label className="pt-rb-commission-label" htmlFor="commission-pct">
                  {t('rebalancing.commissionPct')}
                </label>
                <input
                  id="commission-pct"
                  type="number"
                  min={0}
                  step={0.01}
                  value={commissionPct}
                  placeholder={t('common.example', { value: '0.1' })}
                  onChange={(e) => {
                    const v = parseNumericInput(e.target.value);
                    handleCommissionChange(v, commissionMin);
                  }}
                  className="pt-rb-commission-input"
                />
              </div>
              <div className="pt-rb-field">
                <label className="pt-rb-commission-label" htmlFor="commission-min">
                  {t('rebalancing.commissionMin')}
                </label>
                <input
                  id="commission-min"
                  type="number"
                  min={0}
                  step={0.01}
                  value={commissionMin}
                  placeholder={t('common.example', { value: '1.00' })}
                  onChange={(e) => {
                    const v = parseNumericInput(e.target.value);
                    handleCommissionChange(commissionPct, v);
                  }}
                  className="pt-rb-commission-input"
                />
              </div>
              <div className="pt-rb-formula">
                {t('rebalancing.commissionFormula')}
              </div>
            </div>
          </details>

          {rebalData && (() => {
            const pools = (rebalData.pools ?? []).filter((p: any) => p.target_pct > 0);
            const budget = (rebalData.total_apport ?? 0);
            const totalCurrent = rebalData.total_current ?? 0;
            const showFees = commissionPct > 0 || commissionMin > 0;

            // injection_total_needed is computed server-side (single source of truth,
            // shared with the actual "injection seule" allocation algorithm) — see
            // compute_injection_total_needed in rebalancing_service.py. null means even
            // an unlimited injection can't reach every target without selling.
            const totalNeeded: number | null = rebalData.injection_total_needed ?? null;
            const isFullyRebalanced = totalNeeded !== null && budget >= totalNeeded - 0.5;

            // Always name the total capital being distributed on its own line — liquidity
            // already sitting on the account plus whatever was typed into "Capital à injecter".
            const liquidityNote = t('rebalancing.liquidityIncluded', { liquidity: formatEUR(budget) });

            // Pools with target_pct≈0 that still hold real value (e.g. a "Legacy" pool) —
            // see find_untargeted_pools_with_value in rebalancing_service.py. Their presence
            // is *why* injection_total_needed can be null; name them instead of a vague
            // "even with unlimited capital" message.
            const blockingPools = rebalData.injection_blocking_pools ?? [];
            const blockingAmount = blockingPools.reduce((s: number, p: any) => s + p.current_value, 0);
            const blockingNames = blockingPools.map((p: any) => p.name).join(', ');

            return (
              <>
                {/* Sufficiency banner */}
                {rebalMode === 'contribution' && budget > 0 && (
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
                )}

                {/* Banner Hybrid */}
                {rebalMode === 'hybrid' && (() => {
                  const residualGap = pools.reduce((sum: number, p: any) => {
                    const afterValue = p.current_value + p.hybrid_amount;
                    const targetValue = rebalData.total_after * p.target_pct;
                    return sum + Math.max(0, targetValue - afterValue);
                  }, 0.0);
                  const isHybridSufficient = residualGap < 0.50;

                  return (
                    <div className={isHybridSufficient ? 'pt-rb-banner pt-rb-banner--ok' : 'pt-rb-banner pt-rb-banner--warning'}>
                      <span className="pt-rb-banner-icon">{isHybridSufficient ? '✅' : '⚠️'}</span>
                      <div className="pt-rb-banner-text">
                        {isHybridSufficient ? (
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
                })()}

                {/* Pool simulation grid */}
                <div className="pt-rb-grid">
                  {pools.map((p: any) => {
                    const amount = rebalMode === 'contribution' ? p.injection_amount
                    : rebalMode === 'hybrid' ? p.hybrid_amount
                    : p.rebalance_amount;
                    const fee = rebalMode === 'contribution' ? (p.injection_fee ?? 0)
                    : rebalMode === 'hybrid' ? (p.hybrid_fee ?? 0)
                    : (p.rebalance_fee ?? 0);
                    const net = rebalMode === 'contribution' ? (p.injection_net ?? 0)
                    : rebalMode === 'hybrid' ? (p.hybrid_net ?? 0)
                    : (p.rebalance_net ?? 0);
                    const afterValue = p.current_value + amount;
                    // "hard" (Rééquilibrage complet) never injects liquidity — rebalance_amount
                    // is computed against total_current, so the resulting % must be too.
                    // total_after (which includes uninvested cash) only applies when this
                    // mode's amount actually grows the total (contribution/hybrid).
                    const afterTotal = rebalMode === 'hard' ? totalCurrent : rebalData.total_after;
                    const afterPct = afterTotal > 0 ? afterValue / afterTotal * 100 : 0;
                    const targetPct = p.target_pct * 100;
                    const currentPct = p.current_pct;
                    const isSell = amount < -0.01;
                    const gapBefore = currentPct - targetPct;
                    const gapAfter = afterPct - targetPct;
                    const levelBefore = severityLevel(gapBefore, toleranceOkPct, toleranceWarningPct);
                    const levelAfter = severityLevel(gapAfter, toleranceOkPct, toleranceWarningPct);
                    // Self-explanatory label text — severity only, no over/under direction (a
                    // pool with no action could be overweight or under-funded; that distinction
                    // still surfaces via underweightTooltip below, just not in the label itself).
                    const severityLabelKey = levelBefore === 'ok' ? 'onTargetLabel'
                      : levelBefore === 'warning' ? 'warningLabel' : 'dangerLabel';
                    const severityLabelText = t(`rebalancing.${severityLabelKey}`, { ok: toleranceOkPct, warning: toleranceWarningPct });

                    return (
                      <div key={p.id} className="pt-rb-pool"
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
                          <span className="pt-rb-bar-label">{t('common.current')}</span>
                          {/* targetPct > 0 guaranteed by filter(p.target_pct > 0) — scale is always targetPct * 1.5 */}
                          {(() => { const scale = targetPct * 1.5; return (
                          <div className="pt-rb-track">
                            <div className="pt-rb-fill pt-rb-fill--before" style={{
                              background: SEVERITY_BAR_COLOR[levelBefore],
                              width: `${Math.min(100, currentPct / scale * 100)}%` }} />
                            <div className="pt-rb-marker"
                              style={{ left: `${Math.min(100, targetPct / scale * 100)}%` }} />
                          </div>
                          ); })()}
                          <span className="pt-bold" style={{ color: SEVERITY_TEXT_COLOR[levelBefore] }}>
                            {currentPct.toFixed(1)}%
                          </span>
                          <span className="pt-rb-gap" style={{ color: SEVERITY_TEXT_COLOR[levelBefore] }}>
                            {t('rebalancing.gapCurrent')} : <strong>{gapBefore > 0 ? '+' : ''}{gapBefore.toFixed(1)}%</strong>
                          </span>

                          <span className="pt-rb-bar-label">{t('rebalancing.after')}</span>
                          {(() => { const scale = targetPct * 1.5; return (
                          <div className="pt-rb-track">
                            <div className="pt-rb-fill pt-rb-fill--after" style={{
                              background: SEVERITY_BAR_COLOR[levelAfter],
                              width: `${Math.min(100, afterPct / scale * 100)}%` }} />
                            <div className="pt-rb-marker"
                              style={{ left: `${Math.min(100, targetPct / scale * 100)}%` }} />
                          </div>
                          ); })()}
                          <span className="pt-bold" style={{ color: SEVERITY_TEXT_COLOR[levelAfter] }}>
                            {afterPct.toFixed(1)}%
                          </span>
                          <span className="pt-rb-gap" style={{ color: SEVERITY_TEXT_COLOR[levelAfter] }}>
                            {t('rebalancing.gapTarget')} : <strong>{gapAfter > 0 ? '+' : ''}{gapAfter.toFixed(1)}%</strong>
                          </span>
                        </div>

                        <div className="pt-rb-values">
                          {formatEUR(p.current_value)} → {formatEUR(afterValue)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            );
          })()}

          {!rebalData && (
            <div className="pt-empty">
              {t('rebalancing.noDataHint')}
            </div>
          )}
        </CardBody>
      </Card>
    </PageSection>
  );
}
