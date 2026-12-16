// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  FormGroup,
  FormSelect,
  FormSelectOption,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
} from '@patternfly/react-core';
import type { Transaction } from '../../types';
import { TRANSACTION_TYPES } from '../../utils/transactionConstants';
import { valueLabel } from '../../utils/valueLabels';
import { useTransactionForm } from '../../hooks/useTransactionForm';
import EcbRateButton from '../../components/EcbRateButton';
import { DepositAmountField, DepositWalletFields } from './DepositWithdrawalFields';
import TradeFields from './TradeFields';
import { FeeModeToggle, QuantityField, UnitPriceField } from './QuantityFields';
import FractionalExecutions from './FractionalExecutions';
import LinkedFeesSection from './LinkedFeesSection';

interface TransactionModalProps {
  isOpen: boolean;
  portfolioId: string;
  editingTx: Transaction | null;
  /** The edited transaction's fees; undefined if they could not be loaded (left untouched). */
  linkedFees: Transaction[] | undefined;
  onClose: () => void;
}

/** Add/edit transaction form: the hook owns the state and fee auto-fills, the sections render it. */
export default function TransactionModal({ isOpen, portfolioId, editingTx, linkedFees, onClose }: TransactionModalProps) {
  const { t } = useTranslation();
  const formApi = useTransactionForm(isOpen, portfolioId, editingTx, linkedFees, onClose);
  const {
    form, setField, error, isEditing, isLoading, accounts, flatFee, operationType,
    handleTypeChange, handleAccountChange, handleSubmit,
  } = formApi;
  // Both rate fields (Actif/Frais/Revenu and Dépôt/Retrait) offer the ECB rate on click
  const ecbRateButton = (
    <EcbRateButton currency={form.currency} date={form.date} onRate={(rate) => setField('exchange_rate', rate)} />
  );

  return (
    <Modal
      variant={ModalVariant.large}
      isOpen={isOpen}
      onClose={onClose}
      onEscapePress={onClose}
    >
      <ModalHeader title={isEditing ? t('transactions.editTransaction') : t('transactions.newTransaction')} />
      <ModalBody>
      {error && (
        <Alert variant="danger" title={error} isInline style={{ marginBottom: '1rem' }} />
      )}

      {/* Type — en premier car ne dépend d'aucune autre sélection */}
      <FormGroup label={t('transactions.fields.type')} isRequired fieldId="tx-type" style={{ marginBottom: '1rem' }}>
        <FormSelect
          id="tx-type"
          value={form.type}
          onChange={handleTypeChange}
          aria-label={t('transactions.fields.type')}
          style={{ width: '100%' }}
        >
          {TRANSACTION_TYPES.map((txType) => (
            <FormSelectOption key={txType} value={txType} label={valueLabel(t, 'transactionType', txType)} />
          ))}
        </FormSelect>
      </FormGroup>

      {/* Compte — reset ticker si le compte change */}
      <FormGroup label={t('transactions.fields.account')} isRequired fieldId="tx-account" style={{ marginBottom: '1rem' }}>
        <FormSelect
          id="tx-account"
          value={form.account_id}
          onChange={handleAccountChange}
          aria-label={t('transactions.fields.account')}
          style={{ width: '100%' }}
        >
          <FormSelectOption value="" label={t('transactions.selectAccount')} isDisabled />
          {accounts.map((acc) => (
            <FormSelectOption key={acc.id} value={String(acc.id)} label={acc.name} />
          ))}
        </FormSelect>
      </FormGroup>

      {form.type === 'Dépôt/Retrait'
        ? <DepositWalletFields {...formApi} ecbRateButton={ecbRateButton} />
        : <TradeFields {...formApi} ecbRateButton={ecbRateButton} />}

      {form.type === 'Dépôt/Retrait' && <DepositAmountField {...formApi} />}

      {form.type === 'Frais' && <FeeModeToggle {...formApi} />}

      {/* Quantité — masquée en mode Forfait, Dépôt/Retrait ou ordre fractionné actif */}
      {form.type !== 'Dépôt/Retrait' && (form.type !== 'Frais' || !flatFee) && !form.fractional_order && (
        <QuantityField {...formApi} />
      )}

      {/* Exécutions (ordre fractionné) — zone complète affichée après le toggle */}
      {form.type === 'Actif' && !isEditing && form.fractional_order && <FractionalExecutions {...formApi} />}

      {/* Bandeau info si exécution fractionnée (édition) */}
      {isEditing && editingTx?.fractional_parent_id && (
        <div style={{ background: '#FFF7E6', border: '1px solid #F0AB00', borderRadius: 6, padding: '0.5rem 0.75rem', marginBottom: '0.75rem', fontSize: '0.82rem', color: '#795600' }}>
          {t('transactions.fractionalParentNote')}
        </div>
      )}

      {/* Prix unitaire — masqué pour Dépôt/Retrait et ordre fractionné actif */}
      {form.type !== 'Dépôt/Retrait' && !form.fractional_order && <UnitPriceField {...formApi} />}

      {/* Linked fees — Actif only (a grant never carries fees), each in its own currency */}
      {form.type === 'Actif' && operationType !== 'grant' && <LinkedFeesSection {...formApi} editingTx={editingTx} />}

      </ModalBody>
      <ModalFooter>
        <Button
          key="submit"
          variant="primary"
          onClick={handleSubmit}
          isLoading={isLoading}
          isDisabled={isLoading}
        >
          {isEditing ? t('common.save') : t('common.add')}
        </Button>
        <Button key="cancel" variant="link" onClick={onClose} isDisabled={isLoading}>
          {t('common.cancel')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
