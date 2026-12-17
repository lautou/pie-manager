// SPDX-License-Identifier: AGPL-3.0-or-later
// Editable list of a transaction's linked fee lines (issue #173). Each line is a fee product
// and an amount in that product's own currency, typed exactly as the broker shows it; the
// EUR equivalent is shown read-only for non-EUR lines.
import { useTranslation } from 'react-i18next';
import { Button } from '@patternfly/react-core';
import { TrashIcon } from '@patternfly/react-icons';
import type { Product } from '../types';
import { type FeeLine, feeLineEur } from '../utils/feeLines';
import { formatEUR } from '../utils/format';
import { parseNumericInput } from '../utils/numericInput';
import '../pages/transactions/transactions.css';

interface Props {
  lines: FeeLine[];
  onChange: (lines: FeeLine[]) => void;
  // Fee products a line may pick (EUR or the transaction's currency).
  feeProducts: Product[];
  // All products, to resolve the currency of a line whose product is not in feeProducts.
  products: Product[];
  exchangeRate: number;
  disabled?: boolean;
}

export default function FeeLinesEditor({ lines, onChange, feeProducts, products, exchangeRate, disabled = false }: Props) {
  const { t } = useTranslation();

  const update = (index: number, patch: Partial<FeeLine>) =>
    onChange(lines.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  return (
    <div>
      <div className="tx-fee-title">{t('transactions.feeLines.title')}</div>
      {lines.length === 0 && (
        <div className="tx-fee-empty">{t('transactions.feeLines.empty')}</div>
      )}
      {lines.map((line, index) => {
        const currency = products.find((p) => p.ticker === line.ticker)?.currency ?? '';
        // Keep a line's current product selectable even if it is no longer eligible
        // (e.g. a legacy fee recorded before the currency rule existed).
        const options = line.ticker && !feeProducts.some((p) => p.ticker === line.ticker)
          ? [{ ticker: line.ticker, name: '' }, ...feeProducts]
          : feeProducts;
        return (
          <div key={index} className="tx-fee-row">
            <select
              aria-label={t('transactions.feeLines.product')}
              value={line.ticker}
              disabled={disabled}
              onChange={(e) => update(index, { ticker: e.target.value })}
              className="tx-fee-input tx-fee-ticker"
            >
              <option value="">{t('transactions.feeLines.selectProduct')}</option>
              {options.map((p) => (
                <option key={p.ticker} value={p.ticker}>{p.name ? `${p.ticker} — ${p.name}` : p.ticker}</option>
              ))}
            </select>
            <input
              aria-label={t('transactions.feeLines.amount')}
              type="number" min={0} step={0.01}
              value={line.amount}
              disabled={disabled}
              onFocus={(e) => e.target.select()}
              onChange={(e) => update(index, { amount: parseNumericInput(e.target.value) })}
              className="tx-fee-input tx-w-100"
            />
            <span className="tx-fee-currency">{currency}</span>
            {currency !== '' && currency !== 'EUR' && (
              <span className="tx-hint">
                {t('transactions.feeLines.eurEquivalent', { amount: formatEUR(feeLineEur(line, products, exchangeRate)) })}
              </span>
            )}
            {!disabled && (
              <Button variant="plain" size="sm" aria-label={t('transactions.feeLines.remove')}
                onClick={() => onChange(lines.filter((_, i) => i !== index))}>
                <TrashIcon />
              </Button>
            )}
          </div>
        );
      })}
      {!disabled && (
        <Button variant="link" size="sm" isInline onClick={() => onChange([...lines, { ticker: '', amount: 0 }])}>
          {t('transactions.feeLines.add')}
        </Button>
      )}
    </div>
  );
}
