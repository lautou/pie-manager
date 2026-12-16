// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardTitle } from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { formatEUR, formatPct1 } from '../../utils/format';
import type { PoolDashboard } from '../../types';
import { gapColor, getPoolColor, isActivePool, signPrefix } from './dashboard.utils';

/**
 * Per-pool detail: value, current share, target and gap. The current share and gap come from
 * the backend, computed against invested assets (`invested_eur`), never the total portfolio.
 */
export default function PoolTable({
  pools,
  onSelectPool,
}: {
  pools: PoolDashboard[];
  onSelectPool: (name: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardTitle>{t('dashboard.detailByPool')}</CardTitle>
      <CardBody>
        <Table aria-label={t('dashboard.pools')} variant="compact">
          <Thead>
            <Tr>
              <Th>{t('common.pool')}</Th>
              <Th>{t('common.strategy')}</Th>
              <Th>{t('common.value')}</Th>
              <Th>{t('common.current')}</Th>
              <Th>{t('common.target')}</Th>
              <Th>{t('common.gap')}</Th>
            </Tr>
          </Thead>
          <Tbody>
            {pools
              .filter(isActivePool)
              .map((pool) => (
                <Tr key={pool.id} style={{ cursor: 'pointer' }} onRowClick={() => onSelectPool(pool.name)}>
                  <Td>
                    <span style={{
                      display: 'inline-block', width: 10, height: 10,
                      borderRadius: '50%',
                      backgroundColor: getPoolColor(pool.name, pools),
                      marginRight: 6,
                    }} />
                    {pool.name}
                  </Td>
                  <Td>{pool.strategy}</Td>
                  <Td>{formatEUR(pool.current_value_eur)}</Td>
                  <Td>{formatPct1(pool.current_pct)}</Td>
                  <Td>{formatPct1(pool.target_pct * 100)}</Td>
                  <Td style={{
                    color: gapColor(pool.gap_pct),
                    fontWeight: Math.abs(pool.gap_pct) > 5 ? 'bold' : 'normal',
                  }}>
                    {signPrefix(pool.gap_pct)}{formatPct1(pool.gap_pct)}
                  </Td>
                </Tr>
              ))}
          </Tbody>
        </Table>
      </CardBody>
    </Card>
  );
}
