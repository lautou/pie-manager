// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { formatCompactEUR, formatEUR } from '../../utils/format';
import { parseNumericInput } from '../../utils/numericInput';
import type { RebalMode } from './rebalancing.utils';

const INJECTION_PRESETS = [0, 1000, 5000, 10000, 20000, 50000];

interface SimulatorControlsProps {
  mode: RebalMode;
  injection: number;
  liquidityEur: number;
  loading: boolean;
  commissionPct: number;
  commissionMin: number;
  onInjectionChange: (value: number) => void;
  onCommissionChange: (commissionPct: number, commissionMin: number) => void;
}

/** The simulator's inputs: mode description, capital to inject with presets, brokerage fees. */
export default function SimulatorControls({
  mode, injection, liquidityEur, loading, commissionPct, commissionMin,
  onInjectionChange, onCommissionChange,
}: SimulatorControlsProps) {
  const { t } = useTranslation();
  return (
    <>
      {/* Strategy description */}
      <div className={mode === 'contribution'
        ? 'pt-rb-mode-desc pt-rb-mode-desc--contribution'
        : 'pt-rb-mode-desc pt-rb-mode-desc--selling'}>
        {mode === 'contribution'
          ? t('rebalancing.modeDesc.contribution')
          : mode === 'hybrid'
          ? t('rebalancing.modeDesc.hybrid')
          : t('rebalancing.modeDesc.hard')}
      </div>

      {/* Capital input + presets — hidden for Hard Rebalancing (no injection) */}
      {mode !== 'hard' && (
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
              onChange={(e) => onInjectionChange(parseNumericInput(e.target.value))}
              className="pt-rb-injection-input"
            />
            <span className="pt-rb-hint">{t('rebalancing.plusLiquidity', { amount: formatEUR(liquidityEur) })}</span>
          </div>
        </div>
        <div className="pt-rb-presets">
          {INJECTION_PRESETS.map(v => (
            <button key={v} onClick={() => onInjectionChange(v)}
              className={injection === v ? 'pt-rb-preset pt-rb-preset--selected' : 'pt-rb-preset'}>
              {v === 0 ? t('rebalancing.cashOnly') : `+${formatCompactEUR(v)}`}
            </button>
          ))}
        </div>
        {loading && <span className="pt-rb-hint">{t('rebalancing.calculating')}</span>}
      </div>
      )}
      {mode === 'hard' && loading && (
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
              onChange={(e) => onCommissionChange(parseNumericInput(e.target.value), commissionMin)}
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
              onChange={(e) => onCommissionChange(commissionPct, parseNumericInput(e.target.value))}
              className="pt-rb-commission-input"
            />
          </div>
          <div className="pt-rb-formula">
            {t('rebalancing.commissionFormula')}
          </div>
        </div>
      </details>
    </>
  );
}
