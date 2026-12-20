// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import {
  Button,
  FormSelect,
  FormSelectOption,
  Switch,
  TextInput,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from '@patternfly/react-core';
import FrDatePicker from '../../components/FrDatePicker';
import type { Broker } from '../../types';

export interface TransactionFilters {
  dateFrom: string;
  dateTo: string;
  ticker: string;
  accountId: string;
  currency: string;
}

interface TransactionsToolbarProps {
  filters: TransactionFilters;
  /** Applies a filter change (the page also goes back to its first page). */
  onFiltersChange: (patch: Partial<TransactionFilters>) => void;
  accounts: Pick<Broker, 'id' | 'name'>[];
  availableCurrencies: string[];
  showDevise: boolean;
  onShowDeviseChange: (checked: boolean) => void;
  onAdd: () => void;
}

/** Filters bar, currency-columns switch and the "new transaction" button. */
export default function TransactionsToolbar({
  filters, onFiltersChange, accounts, availableCurrencies, showDevise, onShowDeviseChange, onAdd,
}: TransactionsToolbarProps) {
  const { t } = useTranslation();
  return (
    <Toolbar>
      <ToolbarContent>
        <ToolbarItem>
          <FrDatePicker
            value={filters.dateFrom}
            ariaLabel={t('admin.from')}
            onChange={(iso) => onFiltersChange({ dateFrom: iso })}
          />
        </ToolbarItem>
        <ToolbarItem>
          <FrDatePicker
            value={filters.dateTo}
            ariaLabel={t('admin.to')}
            onChange={(iso) => onFiltersChange({ dateTo: iso })}
          />
        </ToolbarItem>
        <ToolbarItem>
          <TextInput
            type="text"
            aria-label={t('transactions.fields.ticker')}
            placeholder={t('transactions.fields.ticker')}
            value={filters.ticker}
            onChange={(_e, val) => onFiltersChange({ ticker: val })}
          />
        </ToolbarItem>
        <ToolbarItem>
          <FormSelect
            aria-label={t('common.account')}
            value={filters.accountId}
            // Reset currency filter when switching account — server-side data will change
            onChange={(_event, value) => onFiltersChange({ accountId: value, currency: '' })}
            style={{ minWidth: '160px' }}
          >
            <FormSelectOption value="" label={t('common.all')} />
            {accounts.map((acc) => (
              <FormSelectOption key={acc.id} value={String(acc.id)} label={acc.name} />
            ))}
          </FormSelect>
        </ToolbarItem>
        <ToolbarItem>
          <FormSelect
            aria-label={t('common.currency')}
            value={filters.currency}
            onChange={(_event, value) => onFiltersChange({ currency: value })}
            style={{ minWidth: '100px' }}
          >
            <FormSelectOption value="" label={t('transactions.allCurrencies')} />
            {availableCurrencies.map((currency) => (
              <FormSelectOption key={currency} value={currency} label={currency} />
            ))}
          </FormSelect>
        </ToolbarItem>
        <ToolbarItem>
          <Switch
            id="toggle-devise"
            label={t('transactions.fields.currencyColumns')}
            isChecked={showDevise}
            onChange={(_e, checked) => onShowDeviseChange(checked)}
          />
        </ToolbarItem>
        <ToolbarItem align={{ default: "alignEnd" }}>
          <Button variant="primary" onClick={onAdd}>
            {t('transactions.newTransaction')}
          </Button>
        </ToolbarItem>
      </ToolbarContent>
    </Toolbar>
  );
}
