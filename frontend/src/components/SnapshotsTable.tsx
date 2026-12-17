// SPDX-License-Identifier: AGPL-3.0-or-later
import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Card, CardBody, CardTitle,
  Pagination,
  Content, ContentVariants,
} from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { formatEUR } from '../utils/format';
import type { DailySnapshot } from '../types';
import './charts.css';

interface SnapshotsTableProps {
  sortedDaily: DailySnapshot[];
  snapPage: number;
  setSnapPage: (page: number) => void;
  onRowClick: (snap: DailySnapshot) => void;
}

const SnapshotRow = React.memo(function SnapshotRow({
  snap,
  onRowClick,
}: {
  snap: DailySnapshot;
  onRowClick: (snap: DailySnapshot) => void;
}) {
  const handleClick = useCallback(() => onRowClick(snap), [onRowClick, snap]);
  return (
    <Tr className="chart-snapshot-row" onRowClick={handleClick}>
      <Td>{snap.date}</Td>
      <Td>{formatEUR(snap.total_eur)}</Td>
      <Td>{formatEUR(snap.offensive_eur)}</Td>
      <Td>{formatEUR(snap.defensive_eur)}</Td>
    </Tr>
  );
});

function SnapshotsTable({
  sortedDaily,
  snapPage,
  setSnapPage,
  onRowClick,
}: SnapshotsTableProps) {
  const { t } = useTranslation();
  const [perPage, setPerPage] = useState(15);

  const reversed = useMemo(() => [...sortedDaily].reverse(), [sortedDaily]);

  const totalPages = useMemo(
    () => Math.ceil(reversed.length / perPage),
    [reversed.length, perPage],
  );

  const page = Math.min(snapPage, totalPages || 1);

  const pageItems = useMemo(
    () => reversed.slice((page - 1) * perPage, page * perPage),
    [reversed, page, perPage],
  );

  const handleSetPage = useCallback(
    (_e: React.MouseEvent | React.KeyboardEvent | MouseEvent, p: number) =>
      setSnapPage(p),
    [setSnapPage],
  );

  const handlePerPageSelect = useCallback(
    (_e: React.MouseEvent | React.KeyboardEvent | MouseEvent, newPerPage: number) => {
      setPerPage(newPerPage);
      setSnapPage(1);
    },
    [setSnapPage],
  );

  return (
    <Card>
      <CardTitle>{t('performance.snapshots.title', { count: sortedDaily.length })}</CardTitle>
      <CardBody>
        {sortedDaily.length === 0 ? (
          <Content>
            <Content component={ContentVariants.p}>{t('performance.snapshots.empty')}</Content>
          </Content>
        ) : (
          <>
            <Table aria-label={t('performance.snapshots.aria')} variant="compact">
              <Thead>
                <Tr>
                  <Th>{t('common.date')}</Th>
                  <Th>{t('performance.snapshots.totalEur')}</Th>
                  <Th>{t('performance.snapshots.offensiveEur')}</Th>
                  <Th>{t('performance.snapshots.defensiveEur')}</Th>
                </Tr>
              </Thead>
              <Tbody>
                {pageItems.map((s) => (
                  <SnapshotRow key={s.id} snap={s} onRowClick={onRowClick} />
                ))}
              </Tbody>
            </Table>
            <Pagination
              itemCount={reversed.length}
              perPage={perPage}
              page={page}
              onSetPage={handleSetPage}
              onPerPageSelect={handlePerPageSelect}
              perPageOptions={[
                { title: '15', value: 15 },
                { title: '25', value: 25 },
                { title: '50', value: 50 },
              ]}
              isCompact
              className="chart-snapshots-pagination"
            />
          </>
        )}
      </CardBody>
    </Card>
  );
}

export default React.memo(SnapshotsTable);
