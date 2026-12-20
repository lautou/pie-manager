// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import FeeLinesEditor from '../../components/FeeLinesEditor';
import { formatEUR, formatRatePct, formatWholeEUR } from '../../utils/format';
import { isWeekendNewYork } from '../../utils/commission';
import { totalFeesEur } from '../../utils/feeLines';
import { fractionalOrderTotals } from '../../utils/fractionalExecutions';
import type { Transaction } from '../../types';
import type { TransactionFormApi } from './types';
import './transactions.css';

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
  // A fractional order's trade amount is all its executions, not just the first one.
  const tradeEur = fractionalOrderTotals(form, form.fractional_order ? form.additional_executions : []).eur;
  return (
    <div className="tx-fees-panel">
      <div className="tx-fees-row">
        <FeeLinesEditor lines={form.fees} onChange={setFees} feeProducts={feeProducts}
          products={products} exchangeRate={form.exchange_rate}
          disabled={!!editingTx?.fractional_parent_id} />
        <div className="tx-fees-total">
          {t('transactions.totalCost')}{' '}
          <strong>
            {formatEUR(tradeEur + totalFeesEur(form.fees, products, form.exchange_rate))}
          </strong>
        </div>
      </div>
      <div className="tx-fees-note">
        {t('transactions.brokerageAutoNote')}
        {/* isRevolutFX implies a selected account with a monthly_free_eur; above_monthly_rate is never null */}
        {isRevolutFX && (
          <span className={isWeekendNewYork() ? 'tx-fx-note tx-text-danger' : 'tx-fx-note tx-text-link'}>
            {
              isWeekendNewYork()
              ? ` ${t('transactions.weekendFXNote', { rate: formatRatePct(selectedAccount!.weekend_rate ?? selectedAccount!.above_monthly_rate, 1) })}`
              : ` ${t('transactions.fxVolumeNote', {
                  volume: formatWholeEUR(monthFXTxs.reduce((s, tx) => s + Math.abs(tx.total_amount_eur), 0)),
                  limit: formatWholeEUR(selectedAccount!.monthly_free_eur!),
                })}`
            }
          </span>
        )}
      </div>
    </div>
  );
}
