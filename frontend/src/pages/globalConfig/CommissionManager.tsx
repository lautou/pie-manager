// SPDX-License-Identifier: AGPL-3.0-or-later
/** Brokers table: broker CRUD plus per-broker commission, allowed products and FX settings. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@patternfly/react-core';
import { useAllBrokers, usePortfolios, useProducts,
  useUpdateCommissionSaleRate, useUpdateIncludeFeesInCump,
} from '../../api/queries';
import { useColumnSort, byValue } from '../../hooks/useColumnSort';
import ConfirmModal from '../../components/ConfirmModal';
import type { Broker } from '../../types';
import { useBrokerCrud } from '../../hooks/useBrokerCrud';
import { useCommissionEditor } from '../../hooks/useCommissionEditor';
import { extractApiErrorMessage } from '../../utils/errors';
import BrokerModal from './BrokerModal';
import CommissionRowEditor from './CommissionRowEditor';
import { startFxEdit, startTickersEdit } from './commissionEditActions';
import { formatScheduleSummary } from './globalConfig.utils';
import { DEFAULT_SERIES_COLOR } from '../../theme/chartPalette';
import './globalConfig.css';

export default function CommissionManager() {
  const { t } = useTranslation();
  const putCommissionSaleRate = useUpdateCommissionSaleRate();
  const putIncludeFeesInCump = useUpdateIncludeFeesInCump();
  const { data: accounts = [] } = useAllBrokers();
  const { data: allProducts = [] } = useProducts();
  const { data: portfolios = [] } = usePortfolios();

  const { sorted: sortedAccounts, toggle: toggleAcc, indicator: accInd, thStyle: accTh } =
    // Only the name column is sortable, and Broker.name is always a string.
    useColumnSort<Broker, 'name'>(accounts, byValue(), 'name');

  const brokerCrud = useBrokerCrud(portfolios);
  const {
    brokerEditingId, brokerDeleteTarget, setBrokerDeleteTarget, isDeletingBroker,
    deleteBrokerError, openNewBroker, openEditBroker, handleDeleteBroker, handleConfirmDeleteBroker,
  } = brokerCrud;
  const feeProducts = allProducts.filter(p => p.category === 'Frais');
  const [rowActionError, setRowActionError] = useState<string | null>(null);

  const commissionEditor = useCommissionEditor(allProducts);
  const { editingId, setEditingId, error, openEditCommission } = commissionEditor;

  return (
    <div>
      {/* Broker modal (new / edit) */}
      <BrokerModal
        crud={brokerCrud}
        editingName={accounts.find(a => a.id === brokerEditingId)?.name ?? ''}
        feeProducts={feeProducts}
        portfolios={portfolios}
      />

      {deleteBrokerError && <Alert variant="danger" title={deleteBrokerError} isInline className="gc-alert-below" />}
      {rowActionError && <Alert variant="danger" title={rowActionError} isInline className="gc-alert-below" />}

      {/* Top bar */}
      <div className="gc-toolbar">
        {error && <Alert variant="danger" title={error} isInline />}
        <div className="gc-spacer" />
        <Button variant="primary" size="sm" onClick={openNewBroker}>+ {t('brokers.newBroker')}</Button>
      </div>

      <table className="gc-table">
        <thead>
          <tr className="gc-thead-row">
            <th className="gc-broker-th gc-broker-th-left gc-broker-th-dot"></th>
            <th style={accTh('name')} onClick={() => toggleAcc('name')}>{t('common.broker')}{accInd('name')}</th>
            <th className="gc-broker-th gc-broker-th-left gc-broker-th-currency">{t('brokers.fields.currency')}</th>
            <th className="gc-broker-th gc-broker-th-center" title={t('brokers.fields.isCtoHelp')}>{t('brokers.fields.isCto')}</th>
            <th className="gc-broker-th gc-broker-th-left">{t('brokers.commission.buy')}</th>
            <th className="gc-broker-th gc-broker-th-left">{t('brokers.commission.salePct')}</th>
            <th className="gc-broker-th gc-broker-th-center">
              <span title={t('brokers.commission.feesInCumpHelp')}>{t('brokers.commission.feesInCump')} ℹ️</span>
            </th>
            <th className="gc-broker-th gc-broker-th-left">{t('brokers.commission.allowedProducts')}</th>
            <th className="gc-broker-th gc-broker-th-left" title={t('brokers.fx.help')}>{t('brokers.fx.title')} ℹ️</th>
            <th className="gc-broker-th"></th>
          </tr>
        </thead>
        <tbody>
          {sortedAccounts.map((acc) => (
            <tr key={acc.id}>
              <td className="gc-broker-td gc-broker-td-dot">
                <span className="gc-dot" style={{ backgroundColor: acc.color ?? DEFAULT_SERIES_COLOR }} />
              </td>
              <td className="gc-broker-td gc-broker-td-name">{acc.name}</td>
              <td className="gc-broker-td gc-broker-td-currency">{acc.currency}</td>
              <td className="gc-broker-td gc-broker-td-center">{acc.is_cto ? '✓' : ''}</td>
              <td className="gc-broker-td gc-broker-td-muted">{formatScheduleSummary(acc.commission_schedule, t)}</td>
              <td className="gc-broker-td gc-broker-td-small">
                {acc.commission_sale_rate > 0 ? (
                  <input type="number" min={0} step={0.001} value={acc.commission_sale_rate}
                    onFocus={(e) => e.target.select()}
                    onChange={async (e) => {
                      try {
                        await putCommissionSaleRate(acc.id, parseFloat(e.target.value) || 0);
                        setRowActionError(null);
                      } catch (err) {
                        setRowActionError(extractApiErrorMessage(err, t('brokers.commission.saleRateError')));
                      }
                    }}
                    className="gc-sale-input"
                    title={t('brokers.commission.saleRateTitle', { rate: (acc.commission_sale_rate * 100).toFixed(1) })} />
                ) : acc.commission_schedule ? (
                  <span className="gc-same-as-buy" title={t('brokers.commission.sameAsBuyHelp')}>{t('brokers.commission.sameAsBuy')}</span>
                ) : <span className="gc-subtle">—</span>}
                {acc.commission_sale_rate > 0 && (
                  <span className="gc-sale-pct">({(acc.commission_sale_rate * 100).toFixed(1)}%)</span>
                )}
              </td>
              <td className="gc-broker-td gc-broker-td-center">
                <input type="checkbox" checked={acc.include_fees_in_cump}
                  title={acc.include_fees_in_cump ? t('brokers.commission.feesIncluded') : t('brokers.commission.feesExcluded')}
                  onChange={async () => {
                    try {
                      await putIncludeFeesInCump(acc.id, !acc.include_fees_in_cump);
                      setRowActionError(null);
                    } catch (err) {
                      setRowActionError(extractApiErrorMessage(err, t('brokers.commission.cumpError')));
                    }
                  }}
                  className="gc-checkbox" />
              </td>
              <td className="gc-broker-td gc-broker-td-muted">
                {acc.allowed_tickers ? <span title={acc.allowed_tickers.join(', ')}>{t('brokers.commission.productCount', { count: acc.allowed_tickers.length })}</span> : <em>{t('common.all')}</em>}
              </td>
              <td className="gc-broker-td gc-broker-td-fx">
                {acc.monthly_free_eur !== null ? (
                  <div className="gc-fx-summary">
                    <span>{t('brokers.fx.freeMonthly', { amount: acc.monthly_free_eur })}</span>
                    <span className="gc-subtle">{t('brokers.fx.above', { rate: (acc.above_monthly_rate * 100).toFixed(2) })}</span>
                    {acc.weekend_rate !== null && <span className="gc-subtle">{t('brokers.fx.weekend', { rate: (acc.weekend_rate * 100).toFixed(2) })}</span>}
                  </div>
                ) : <span className="gc-subtle">—</span>}
              </td>
              <td className="gc-broker-td">
                {editingId === acc.id ? (
                  <CommissionRowEditor acc={acc} editor={commissionEditor} allProducts={allProducts} />
                ) : (
                  <div className="gc-broker-actions">
                    <button onClick={() => openEditBroker(acc)} className="gc-broker-btn" title={t('brokers.editHelp')}>✏️</button>
                    <button onClick={() => handleDeleteBroker(acc)} className="gc-broker-btn gc-broker-btn-delete" title={t('brokers.deleteHelp')}>🗑</button>
                    <Button variant="tertiary" size="sm" onClick={() => openEditCommission(acc.id, acc.commission_schedule)}>{t('brokers.commission.tab')}</Button>
                    <Button variant="tertiary" size="sm" onClick={() => { setEditingId(acc.id); startTickersEdit(commissionEditor, acc); }}>{t('brokers.commission.productsTab')}</Button>
                    <Button variant="tertiary" size="sm" onClick={() => { setEditingId(acc.id); startFxEdit(commissionEditor, acc); }}>{t('brokers.fx.title')}</Button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ConfirmModal
        isOpen={!!brokerDeleteTarget}
        title={t('common.confirmDeleteTitle')}
        message={brokerDeleteTarget ? t('brokers.deleteConfirm', { name: brokerDeleteTarget.name }) : ''}
        isLoading={isDeletingBroker}
        onConfirm={handleConfirmDeleteBroker}
        onCancel={() => setBrokerDeleteTarget(null)}
      />
    </div>
  );
}
