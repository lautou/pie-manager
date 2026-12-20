// SPDX-License-Identifier: AGPL-3.0-or-later
/** Popup of a broker's trading settings: commission (tiers, sale rate, fees in the average
 *  cost), allowed products and FX commission, one tab each, saved together. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant, Tab, Tabs, TabTitleText,
} from '@patternfly/react-core';
import type { Broker, Product } from '../../types';
import type { TradingSettingsEditor } from '../../hooks/useTradingSettingsEditor';
import type { TierRow, TradingSettingsForm } from './globalConfig.utils';
import AllowedTickersEditor from './AllowedTickersEditor';
import './globalConfig.css';

type TabKey = 'commission' | 'tickers' | 'fx';

interface FormProps {
  form: TradingSettingsForm;
  update: (changes: Partial<TradingSettingsForm>) => void;
}

/** Selects a number input's text on focus, so typing replaces it. */
const selectOnFocus = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();

function TierGridEditor({ form, update }: FormProps) {
  const { t } = useTranslation();
  const { tiers } = form;
  const setTier = (i: number, changes: Partial<TierRow>) =>
    update({ tiers: tiers.map((tier, j) => (j === i ? { ...tier, ...changes } : tier)) });
  return (
    <div className="gc-tier-grid">
      <table className="gc-tier-table">
        <thead>
          <tr className="gc-thead-row">
            <th className="gc-tier-th gc-tier-th-label">{t('brokers.commission.upTo')}</th>
            <th className="gc-tier-th gc-tier-th-label">{t('brokers.commission.type')}</th>
            <th className="gc-tier-th gc-tier-th-label">{t('brokers.commission.amountOrRate')}</th>
            <th className="gc-tier-th"></th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((tier, i) => (
            <tr key={i} className="gc-tier-row">
              <td className="gc-tier-td">
                <input type="number" min={0} step={1} value={tier.up_to} placeholder={t('brokers.commission.unlimited')} onFocus={selectOnFocus} onChange={(e) => setTier(i, { up_to: e.target.value })} className="gc-tier-input gc-tier-input-w90" />
              </td>
              <td className="gc-tier-td">
                <select value={tier.type} onChange={(e) => setTier(i, { type: e.target.value as TierRow['type'] })} className="gc-tier-input">
                  <option value="flat">{t('brokers.commission.flat')}</option>
                  <option value="percent">{t('brokers.commission.percent')}</option>
                </select>
              </td>
              <td className="gc-tier-td">
                <div className="gc-tier-value">
                  <input type="number" min={0} step={tier.type === 'percent' ? 0.001 : 0.01} value={tier.value} onFocus={selectOnFocus} onChange={(e) => setTier(i, { value: e.target.value })} className="gc-tier-input gc-tier-input-w80" />
                  <span className="gc-tier-unit">{tier.type === 'flat' ? '€' : '%'}</span>
                </div>
              </td>
              <td className="gc-tier-td">
                <button type="button" onClick={() => update({ tiers: tiers.filter((_, j) => j !== i) })} className="gc-tier-remove">×</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => update({ tiers: [...tiers, { up_to: '', type: 'flat', value: '' }] })} className="gc-tier-add">+ {t('brokers.commission.addTier')}</button>
      {tiers.length === 0 && <p className="gc-tier-empty">{t('brokers.commission.emptyGrid')}</p>}
    </div>
  );
}

/** The sale rate and the fees-in-average-cost flag, below the buy tiers. */
function SaleAndCostFields({ form, update }: FormProps) {
  const { t } = useTranslation();
  return (
    <div className="gc-settings-fields">
      <label className="gc-settings-field">
        {t('brokers.tradingSettings.saleRate')}
        <input type="number" min={0} step={0.01} value={form.saleRatePct} onFocus={selectOnFocus}
          onChange={(e) => update({ saleRatePct: e.target.value })} className="gc-fx-input" />
        <span className="gc-subtle">{t('brokers.tradingSettings.saleRateHelp')}</span>
      </label>
      <label className="gc-check-label">
        <input type="checkbox" checked={form.includeFeesInCump}
          onChange={(e) => update({ includeFeesInCump: e.target.checked })} className="gc-checkbox" />
        {t('brokers.commission.feesInCump')}
      </label>
      <div className="gc-subtle">{t('brokers.commission.feesInCumpHelp')}</div>
    </div>
  );
}

function FxCommissionEditor({ form, update }: FormProps) {
  const { t } = useTranslation();
  const fields: [string, keyof TradingSettingsForm, number, string][] = [
    ['brokers.fx.monthlyFree', 'fxMonthlyFree', 1, '1000'],
    ['brokers.fx.aboveRate', 'fxAboveRatePct', 0.01, '1.00'],
    ['brokers.fx.weekendRate', 'fxWeekendRatePct', 0.01, '1.00'],
  ];
  return (
    <div className="gc-fx-editor">
      <div className="gc-fx-hint">{t('brokers.fx.emptyToDisable')}</div>
      <div className="gc-fx-fields">
        {fields.map(([label, key, step, example]) => (
          <label key={key}>{t(label)}
            <input type="number" min={0} step={step} value={form[key] as string} placeholder={t('common.example', { value: example })}
              onFocus={selectOnFocus} onChange={(e) => update({ [key]: e.target.value })} className="gc-fx-input" />
          </label>
        ))}
      </div>
    </div>
  );
}

/** The popup's content for the open broker. Mounted with each popup, so it always starts on
 *  the Commission tab. */
function TradingSettingsContent({ editor, allProducts }: {
  editor: TradingSettingsEditor & { broker: Broker; form: TradingSettingsForm };
  allProducts: Product[];
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<TabKey>('commission');
  const { broker, form, update, error, saving, close, save } = editor;
  const formProps = { form, update };
  return <>
    <ModalHeader title={t('brokers.tradingSettings.title', { name: broker.name })} />
    <ModalBody>
      {error && <Alert variant="danger" title={error} isInline className="gc-alert-below" />}
      <Tabs activeKey={tab} onSelect={(_e, key) => setTab(key as TabKey)}>
        <Tab eventKey="commission" title={<TabTitleText>{t('brokers.commission.tab')}</TabTitleText>}>
          <div className="gc-settings-tab">
            <TierGridEditor {...formProps} />
            <SaleAndCostFields {...formProps} />
          </div>
        </Tab>
        <Tab eventKey="tickers" title={<TabTitleText>{t('brokers.commission.productsTab')}</TabTitleText>}>
          <div className="gc-settings-tab"><AllowedTickersEditor editor={editor} allProducts={allProducts} /></div>
        </Tab>
        <Tab eventKey="fx" title={<TabTitleText>{t('brokers.fx.title')}</TabTitleText>}>
          <div className="gc-settings-tab"><FxCommissionEditor {...formProps} /></div>
        </Tab>
      </Tabs>
    </ModalBody>
    <ModalFooter>
      <Button variant="primary" isLoading={saving} isDisabled={saving} onClick={save}>{t('common.save')}</Button>
      <Button variant="link" isDisabled={saving} onClick={close}>{t('common.cancel')}</Button>
    </ModalFooter>
  </>;
}

/** Open while `editor.broker` is set; closing it (✕ or Cancel) drops whatever wasn't saved. */
export default function TradingSettingsModal({ editor, allProducts }: {
  editor: TradingSettingsEditor;
  allProducts: Product[];
}) {
  const { broker, form } = editor;
  // open() sets the broker and its form together.
  return (
    <Modal variant={ModalVariant.medium} isOpen={broker !== null} onClose={editor.close}>
      {broker && <TradingSettingsContent editor={{ ...editor, broker, form: form! }} allProducts={allProducts} />}
    </Modal>
  );
}
