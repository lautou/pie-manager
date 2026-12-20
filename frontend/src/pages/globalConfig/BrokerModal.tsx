// SPDX-License-Identifier: AGPL-3.0-or-later
/** The broker popup, new or existing: General, Commission, Products and FX tabs, saved together.
 *  A tab holding an unsaved change is marked with a dot. */
import { useTranslation } from 'react-i18next';
import {
  Alert, Button, Modal, ModalBody, ModalFooter, ModalHeader, ModalVariant, Tab, Tabs, TabTitleText,
} from '@patternfly/react-core';
import type { Product, User } from '../../types';
import type { BrokerEditor, BrokerTab } from '../../hooks/useBrokerEditor';
import BrokerGeneralFields from './BrokerGeneralFields';
import { FxCommissionEditor, SaleAndCostFields, TierGridEditor } from './BrokerTradingFields';
import AllowedTickersEditor from './AllowedTickersEditor';
import './globalConfig.css';

interface Props {
  editor: BrokerEditor;
  allProducts: Product[];
  portfolios: User[];
}

/** Open while `editor.isOpen`; closing it (✕ or Cancel) drops whatever wasn't saved. */
export default function BrokerModal({ editor, allProducts, portfolios }: Props) {
  const { t } = useTranslation();
  const { isOpen, isNew, savedName, form, update, tab, setTab, changedTabs, error, saving, close, save } = editor;
  const tabTitle = (key: BrokerTab, labelKey: string) => (
    <TabTitleText>
      {t(labelKey)}
      {changedTabs.includes(key) && <span className="gc-tab-changed" title={t('brokers.unsavedChanges')}> •</span>}
    </TabTitleText>
  );
  return (
    <Modal variant={ModalVariant.medium} isOpen={isOpen} onClose={close}>
      {form && <>
        <ModalHeader title={isNew ? t('brokers.newBroker') : t('brokers.editTitle', { name: savedName })} />
        <ModalBody>
          {error && <Alert variant="danger" title={error} isInline className="gc-alert-below" />}
          <Tabs activeKey={tab} onSelect={(_e, key) => setTab(key as BrokerTab)}>
            <Tab eventKey="general" title={tabTitle('general', 'brokers.generalTab')}>
              <div className="gc-settings-tab">
                <BrokerGeneralFields form={form} update={update} portfolios={portfolios}
                  feeProducts={allProducts.filter(p => p.category === 'Frais')} />
              </div>
            </Tab>
            <Tab eventKey="commission" title={tabTitle('commission', 'brokers.commission.tab')}>
              <div className="gc-settings-tab">
                <TierGridEditor form={form} update={update} />
                <SaleAndCostFields form={form} update={update} />
              </div>
            </Tab>
            <Tab eventKey="tickers" title={tabTitle('tickers', 'brokers.commission.productsTab')}>
              <div className="gc-settings-tab"><AllowedTickersEditor editor={editor} allProducts={allProducts} /></div>
            </Tab>
            <Tab eventKey="fx" title={tabTitle('fx', 'brokers.fx.title')}>
              <div className="gc-settings-tab"><FxCommissionEditor form={form} update={update} /></div>
            </Tab>
          </Tabs>
        </ModalBody>
        <ModalFooter>
          <Button variant="primary" isLoading={saving} isDisabled={saving} onClick={save}>{t('common.save')}</Button>
          <Button variant="link" isDisabled={saving} onClick={close}>{t('common.cancel')}</Button>
        </ModalFooter>
      </>}
    </Modal>
  );
}
