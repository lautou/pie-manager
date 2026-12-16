// SPDX-License-Identifier: AGPL-3.0-or-later
/** Create / edit broker modal: name, currencies, color, CTO flag, default fees, portfolios. */
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant } from '@patternfly/react-core';
import type { Product, User } from '../../types';
import type { useBrokerCrud } from '../../hooks/useBrokerCrud';

type BrokerCrud = ReturnType<typeof useBrokerCrud>;

interface Props {
  crud: BrokerCrud;
  /** Name of the broker being edited, shown in the edit title. */
  editingName: string;
  feeProducts: Product[];
  portfolios: User[];
}

const labelSt: React.CSSProperties = { fontSize: '0.85rem', fontWeight: 600, display: 'block', marginBottom: 4 };
const labelWithHelpSt: React.CSSProperties = { ...labelSt, marginBottom: 2 };
const helpSt: React.CSSProperties = { fontSize: '0.78rem', color: '#6A6E73', marginBottom: 4 };
const inputSt: React.CSSProperties = { padding: '4px 8px', borderRadius: 4, border: '1px solid #ccc', fontSize: '0.9rem' };

export default function BrokerModal({ crud, editingName, feeProducts, portfolios }: Props) {
  const { t } = useTranslation();
  const {
    brokerModal, brokerForm, setBrokerForm, brokerSaving, brokerError,
    closeBrokerModal, toggleBrokerPortfolio, toggleDefaultFee, handleSaveBroker,
  } = crud;

  return (
    <Modal variant={ModalVariant.medium}
      isOpen={brokerModal !== null} onClose={closeBrokerModal}>
      <ModalHeader title={brokerModal === 'new' ? t('brokers.newBroker') : `${t('common.edit')} — ${editingName}`} />
      <ModalBody>
      {brokerError && <Alert variant="danger" title={brokerError} isInline style={{ marginBottom: '0.75rem' }} />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div>
          <label style={labelSt}>{t('brokers.fields.name')} <span style={{ color: '#C9190B' }}>*</span></label>
          <input value={brokerForm.name} onChange={e => setBrokerForm(f => ({ ...f, name: e.target.value }))} style={{ ...inputSt, width: '100%' }} />
        </div>
        <div>
          <label htmlFor="broker-currency" style={labelSt}>{t('brokers.fields.currency')}</label>
          <input id="broker-currency" value={brokerForm.currency} onChange={e => setBrokerForm(f => ({ ...f, currency: e.target.value.toUpperCase() }))} maxLength={3} style={{ ...inputSt, width: 80 }} />
        </div>
        <div>
          <label htmlFor="broker-cash-currencies" style={labelWithHelpSt}>{t('brokers.fields.cashCurrencies')}</label>
          <div style={helpSt}>{t('brokers.fields.cashCurrenciesHelp')}</div>
          <input id="broker-cash-currencies" value={brokerForm.cash_currencies} placeholder="USD, GBP" onChange={e => setBrokerForm(f => ({ ...f, cash_currencies: e.target.value.toUpperCase() }))} style={{ ...inputSt, width: 200 }} />
        </div>
        <div>
          <label style={labelSt}>{t('brokers.fields.color')}</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="color" value={brokerForm.color} onChange={e => setBrokerForm(f => ({ ...f, color: e.target.value }))} style={{ width: 36, height: 32, border: 'none', cursor: 'pointer', borderRadius: 4 }} />
            <span style={{ fontFamily: 'monospace', fontSize: '0.82rem', color: '#6A6E73' }}>{brokerForm.color}</span>
          </div>
        </div>
        <div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer' }}>
            <input type="checkbox" checked={brokerForm.is_cto} onChange={e => setBrokerForm(f => ({ ...f, is_cto: e.target.checked }))} />
            {t('brokers.fields.isCtoLabel')}
          </label>
          <div style={{ fontSize: '0.78rem', color: '#6A6E73', marginTop: 2 }}>{t('brokers.fields.isCtoHelp')}</div>
        </div>
        <div>
          <label style={labelWithHelpSt}>{t('brokers.fields.defaultFees')}</label>
          <div style={helpSt}>{t('brokers.fields.defaultFeesHelp')}</div>
          <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid #eee', borderRadius: 4, padding: '4px 8px' }}>
            {feeProducts.map(p => (
              <label key={p.ticker} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={brokerForm.default_fee_tickers.includes(p.ticker)} onChange={() => toggleDefaultFee(p.ticker)} />
                <span style={{ fontFamily: 'monospace' }}>{p.ticker}</span>
                <span style={{ color: '#6A6E73' }}>{p.name}</span>
              </label>
            ))}
          </div>
        </div>
        <div>
          <label style={labelSt}>{t('common.portfolio')}</label>
          <div style={{ display: 'flex', gap: 12 }}>
            {portfolios.map(p => (
              <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: '0.9rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={brokerForm.portfolio_ids.includes(p.id)} onChange={() => toggleBrokerPortfolio(p.id)} />
                {p.name}
              </label>
            ))}
          </div>
        </div>
      </div>
      </ModalBody>
      <ModalFooter>
        <Button key="save" variant="primary" isLoading={brokerSaving} isDisabled={brokerSaving} onClick={handleSaveBroker}>{t('common.save')}</Button>
        <Button key="cancel" variant="link" onClick={closeBrokerModal}>{t('common.cancel')}</Button>
      </ModalFooter>
    </Modal>
  );
}
