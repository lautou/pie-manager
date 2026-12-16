// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import FeeLinesEditor from '../../components/FeeLinesEditor';
import { formatEUR } from '../../utils/format';
import { isWeekendNewYork } from '../../utils/commission';
import { totalFeesEur } from '../../utils/feeLines';
import type { Transaction } from '../../types';
import type { TransactionFormApi } from './types';

type LinkedFeesSectionProps = Pick<
  TransactionFormApi,
  'form' | 'setFees' | 'feeProducts' | 'products' | 'selectedAccount' | 'isRevolutFX' | 'monthFXTxs'
> & {
  editingTx: Transaction | null;
};

/** Linked fees of an Actif row (the caller hides it for a grant), each in its own currency. */
export default function LinkedFeesSection({
  form, setFees, feeProducts, products, selectedAccount, isRevolutFX, monthFXTxs, editingTx,
}: LinkedFeesSectionProps) {
  const { t } = useTranslation();
  return (
    <div style={{ background: '#f5f5f5', borderRadius: 6, padding: '0.75rem 1rem', marginBottom: '1rem' }}>
      <div style={{ display: 'flex', gap: '2rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <FeeLinesEditor lines={form.fees} onChange={setFees} feeProducts={feeProducts}
          products={products} exchangeRate={form.exchange_rate}
          disabled={!!editingTx?.fractional_parent_id} />
        <div style={{ fontSize: '0.85rem', color: '#6A6E73', paddingBottom: '0.35rem' }}>
          {t('transactions.totalCost')}{' '}
          <strong>
            {formatEUR(Math.abs(form.quantity * form.unit_price * form.exchange_rate) + totalFeesEur(form.fees, products, form.exchange_rate))}
          </strong>
        </div>
      </div>
      <div style={{ fontSize: '0.75rem', color: '#6A6E73', marginTop: '0.5rem' }}>
        {t('transactions.brokerageAutoNote')}
        {isRevolutFX && (
          /* v8 ignore next -- @preserve */
          <span style={{ marginLeft: '0.5rem', color: isWeekendNewYork() ? '#C9190B' : '#0066CC' }}>
            {
              /* v8 ignore start -- @preserve */
              isWeekendNewYork()
              ? ` ${t('transactions.weekendFXNote', { rate: ((selectedAccount?.weekend_rate ?? selectedAccount?.above_monthly_rate ?? 0.01) * 100).toFixed(1) })}`
              : ` ${t('transactions.fxVolumeNote', { volume: monthFXTxs.reduce((s, tx) => s + Math.abs(tx.total_amount_eur), 0).toFixed(0), limit: selectedAccount?.monthly_free_eur ?? 1000 })}`
              /* v8 ignore stop -- @preserve */
            }
          </span>
        )}
      </div>
    </div>
  );
}
