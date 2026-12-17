// SPDX-License-Identifier: AGPL-3.0-or-later
/** Create / edit broker modal: name, currencies, color, CTO flag, default fees, portfolios. */
import { useTranslation } from 'react-i18next';
import { Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant } from '@patternfly/react-core';
import type { Product, User } from '../../types';
import type { useBrokerCrud } from '../../hooks/useBrokerCrud';
import './globalConfig.css';

type BrokerCrud = ReturnType<typeof useBrokerCrud>;

interface Props {
  crud: BrokerCrud;
  /** Name of the broker being edited, shown in the edit title. */
  editingName: string;
  feeProducts: Product[];
  portfolios: User[];
}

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
      {brokerError && <Alert variant="danger" title={brokerError} isInline className="gc-alert-below" />}
      <div className="gc-form-stack">
        <div>
          <label className="gc-label">{t('brokers.fields.name')} <span className="gc-required">*</span></label>
          <input value={brokerForm.name} onChange={e => setBrokerForm(f => ({ ...f, name: e.target.value }))} className="gc-input gc-input-full" />
        </div>
        <div>
          <label htmlFor="broker-currency" className="gc-label">{t('brokers.fields.currency')}</label>
          <input id="broker-currency" value={brokerForm.currency} onChange={e => setBrokerForm(f => ({ ...f, currency: e.target.value.toUpperCase() }))} maxLength={3} className="gc-input gc-input-w80" />
        </div>
        <div>
          <label htmlFor="broker-cash-currencies" className="gc-label gc-label-with-help">{t('brokers.fields.cashCurrencies')}</label>
          <div className="gc-help">{t('brokers.fields.cashCurrenciesHelp')}</div>
          <input id="broker-cash-currencies" value={brokerForm.cash_currencies} placeholder="USD, GBP" onChange={e => setBrokerForm(f => ({ ...f, cash_currencies: e.target.value.toUpperCase() }))} className="gc-input gc-input-w200" />
        </div>
        <div>
          <label className="gc-label">{t('brokers.fields.color')}</label>
          <div className="gc-color-row">
            <input type="color" value={brokerForm.color} onChange={e => setBrokerForm(f => ({ ...f, color: e.target.value }))} className="gc-color-input" />
            <span className="gc-color-value">{brokerForm.color}</span>
          </div>
        </div>
        <div>
          <label className="gc-check-label">
            <input type="checkbox" checked={brokerForm.is_cto} onChange={e => setBrokerForm(f => ({ ...f, is_cto: e.target.checked }))} />
            {t('brokers.fields.isCtoLabel')}
          </label>
          <div className="gc-cto-help">{t('brokers.fields.isCtoHelp')}</div>
        </div>
        <div>
          <label className="gc-label gc-label-with-help">{t('brokers.fields.defaultFees')}</label>
          <div className="gc-help">{t('brokers.fields.defaultFeesHelp')}</div>
          <div className="gc-fee-list">
            {feeProducts.map(p => (
              <label key={p.ticker} className="gc-fee-option">
                <input type="checkbox" checked={brokerForm.default_fee_tickers.includes(p.ticker)} onChange={() => toggleDefaultFee(p.ticker)} />
                <span className="gc-mono">{p.ticker}</span>
                <span className="gc-subtle">{p.name}</span>
              </label>
            ))}
          </div>
        </div>
        <div>
          <label className="gc-label">{t('common.portfolio')}</label>
          <div className="gc-portfolio-options">
            {portfolios.map(p => (
              <label key={p.id} className="gc-portfolio-option">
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
