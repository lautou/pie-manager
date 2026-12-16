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

const thSt = { padding: '6px 8px', textAlign: 'left' as const, borderBottom: '1px solid #ddd' };
const tdSt = { padding: '6px 8px', borderBottom: '1px solid #f0f0f0', verticalAlign: 'top' as const };
const btnSm: React.CSSProperties = { padding: '3px 7px', border: '1px solid #ccc', borderRadius: 4, cursor: 'pointer', fontSize: '0.8rem', background: '#f5f5f5' };

export default function CommissionManager() {
  const { t } = useTranslation();
  const putCommissionSaleRate = useUpdateCommissionSaleRate();
  const putIncludeFeesInCump = useUpdateIncludeFeesInCump();
  const { data: accounts = [] } = useAllBrokers();
  const { data: allProducts = [] } = useProducts();
  const { data: portfolios = [] } = usePortfolios();

  const { sorted: sortedAccounts, toggle: toggleAcc, indicator: accInd, thStyle: accTh } =
    useColumnSort<Broker, keyof Broker & string>(
      accounts,
      byValue(
        /* v8 ignore next -- @preserve */
        (a, col) => String(a[col] ?? ''),
      ),
      'name',
    );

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

      {deleteBrokerError && <Alert variant="danger" title={deleteBrokerError} isInline style={{ marginBottom: '0.75rem' }} />}
      {rowActionError && <Alert variant="danger" title={rowActionError} isInline style={{ marginBottom: '0.75rem' }} />}

      {/* Top bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
        {error && <Alert variant="danger" title={error} isInline />}
        <div style={{ flex: 1 }} />
        <Button variant="primary" size="sm" onClick={openNewBroker}>+ {t('brokers.newBroker')}</Button>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
        <thead>
          <tr style={{ background: '#f5f5f5' }}>
            <th style={{ ...thSt, width: 14 }}></th>
            <th style={accTh('name')} onClick={() => toggleAcc('name')}>{t('common.broker')}{accInd('name')}</th>
            <th style={{ ...thSt, whiteSpace: 'nowrap', color: '#6A6E73' }}>{t('brokers.fields.currency')}</th>
            <th style={{ ...thSt, textAlign: 'center' as const }} title={t('brokers.fields.isCtoHelp')}>{t('brokers.fields.isCto')}</th>
            <th style={thSt}>{t('brokers.commission.buy')}</th>
            <th style={thSt}>{t('brokers.commission.salePct')}</th>
            <th style={{ ...thSt, textAlign: 'center' as const }}>
              <span title={t('brokers.commission.feesInCumpHelp')}>{t('brokers.commission.feesInCump')} ℹ️</span>
            </th>
            <th style={thSt}>{t('brokers.commission.allowedProducts')}</th>
            <th style={{ ...thSt, textAlign: 'left' as const }} title={t('brokers.fx.help')}>{t('brokers.fx.title')} ℹ️</th>
            <th style={{ padding: '6px 8px', borderBottom: '1px solid #ddd' }}></th>
          </tr>
        </thead>
        <tbody>
          {sortedAccounts.map((acc) => (
            <tr key={acc.id}>
              <td style={{ ...tdSt, paddingRight: 0 }}>
                <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: '50%', backgroundColor: acc.color ?? '#6A6E73' }} />
              </td>
              <td style={{ ...tdSt, fontWeight: 500 }}>{acc.name}</td>
              <td style={{ ...tdSt, fontFamily: 'monospace', fontSize: '0.85rem' }}>{acc.currency}</td>
              <td style={{ ...tdSt, textAlign: 'center' as const }}>{acc.is_cto ? '✓' : ''}</td>
              <td style={{ ...tdSt, color: '#6A6E73', fontSize: '0.85rem' }}>{formatScheduleSummary(acc.commission_schedule, t)}</td>
              <td style={{ ...tdSt, fontSize: '0.85rem' }}>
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
                    style={{ width: '70px', padding: '2px 6px', border: '1px solid #ccc', borderRadius: 4, fontSize: '0.85rem' }}
                    title={t('brokers.commission.saleRateTitle', { rate: (acc.commission_sale_rate * 100).toFixed(1) })} />
                ) : acc.commission_schedule ? (
                  <span style={{ color: '#6A6E73', fontSize: '0.82rem', fontStyle: 'italic' }} title={t('brokers.commission.sameAsBuyHelp')}>{t('brokers.commission.sameAsBuy')}</span>
                ) : <span style={{ color: '#aaa' }}>—</span>}
                {acc.commission_sale_rate > 0 && (
                  <span style={{ marginLeft: 4, fontSize: '0.78rem', color: '#6A6E73' }}>({(acc.commission_sale_rate * 100).toFixed(1)}%)</span>
                )}
              </td>
              <td style={{ ...tdSt, textAlign: 'center' as const }}>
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
                  style={{ width: 16, height: 16, cursor: 'pointer' }} />
              </td>
              <td style={{ ...tdSt, color: '#6A6E73', fontSize: '0.85rem' }}>
                {acc.allowed_tickers ? <span title={acc.allowed_tickers.join(', ')}>{t('brokers.commission.productCount', { count: acc.allowed_tickers.length })}</span> : <em>{t('common.all')}</em>}
              </td>
              <td style={{ ...tdSt, fontSize: '0.82rem' }}>
                {acc.monthly_free_eur !== null ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span>{t('brokers.fx.freeMonthly', { amount: acc.monthly_free_eur })}</span>
                    <span style={{ color: '#6A6E73' }}>{t('brokers.fx.above', { rate: (acc.above_monthly_rate * 100).toFixed(2) })}</span>
                    {acc.weekend_rate !== null && <span style={{ color: '#6A6E73' }}>{t('brokers.fx.weekend', { rate: (acc.weekend_rate * 100).toFixed(2) })}</span>}
                  </div>
                ) : <span style={{ color: '#aaa' }}>—</span>}
              </td>
              <td style={tdSt}>
                {editingId === acc.id ? (
                  <CommissionRowEditor acc={acc} editor={commissionEditor} allProducts={allProducts} />
                ) : (
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                    <button onClick={() => openEditBroker(acc)} style={{ ...btnSm }} title={t('brokers.editHelp')}>✏️</button>
                    <button onClick={() => handleDeleteBroker(acc)} style={{ ...btnSm, background: '#FAEAE8', border: '1px solid #C9190B', color: '#C9190B' }} title={t('brokers.deleteHelp')}>🗑</button>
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
