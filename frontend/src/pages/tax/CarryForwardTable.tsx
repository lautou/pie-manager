// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Button } from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { useState } from 'react';
import type { FiscalCarryForward } from '../../types';
import CarryForwardRow from './CarryForwardRow';
import NewCarryForwardRow from './NewCarryForwardRow';
import { buildAvailableYears } from './tax.utils';
import './tax.css';

/** The carry-forward losses table, with its "add a year" button and create row. */
export default function CarryForwardTable({
  entries,
  portfolioId,
}: {
  entries: FiscalCarryForward[];
  portfolioId: number;
}) {
  const { t } = useTranslation();
  const [addingNew, setAddingNew] = useState(false);
  const availableYears = buildAvailableYears(entries);

  return (
    <>
      <Table aria-label={t('taxation.carryForwardTable')}>
        <Thead>
          <Tr>
            <Th>{t('taxation.year')}</Th>
            <Th>{t('taxation.amountMV')}</Th>
            <Th>{t('taxation.remainingToOffset')}</Th>
            <Th>{t('common.actions')}</Th>
          </Tr>
        </Thead>
        <Tbody>
          {entries.map((entry) => (
            <CarryForwardRow
              key={entry.id}
              entry={entry}
              portfolioId={portfolioId}
            />
          ))}

          {addingNew && availableYears.length > 0 && (
            <NewCarryForwardRow
              portfolioId={portfolioId}
              availableYears={availableYears}
              onCancel={() => setAddingNew(false)}
            />
          )}

          {entries.length === 0 && !addingNew && (
            <Tr>
              <Td colSpan={4}>
                <em>{t('taxation.noEntries')}</em>
              </Td>
            </Tr>
          )}
        </Tbody>
      </Table>

      {/* "Ajouter une année" button */}
      {!addingNew && availableYears.length > 0 && (
        <Button
          variant="secondary"
          onClick={() => setAddingNew(true)}
          className="tax-mt-1"
        >
          {t('taxation.addYear')}
        </Button>
      )}
    </>
  );
}
