// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Content, Modal, ModalBody, ModalHeader, ModalVariant } from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { formatEUR, formatPct1, formatUnitPrice, formatNumber } from '../../utils/format';
import type { Holding, PoolDashboard } from '../../types';
import TickerLink from '../../components/TickerLink';
import { gapColor, poolPositionsSorted, signPrefix } from './dashboard.utils';

/** Popup listing a pool's positions, with its target, current share and gap. */
export default function PoolPositionsModal({
  poolName,
  holdings,
  pools,
  onClose,
  onOpenComposition,
}: {
  poolName: string;
  holdings: Holding[] | undefined;
  pools: PoolDashboard[];
  onClose: () => void;
  onOpenComposition: (ticker: string) => void;
}) {
  const { t } = useTranslation();
  /* v8 ignore next -- @preserve */
  const poolPositions = poolPositionsSorted(holdings ?? [], poolName);
  const poolInfo = pools.find(p => p.name === poolName);
  const poolTotal = poolPositions.reduce((s, p) => s + p.value_eur, 0);
  /* v8 ignore next -- @preserve */
  const poolInfoSuffix = poolInfo ? ` — ${poolInfo.strategy} — ${formatEUR(poolInfo.current_value_eur)}` : '';

  return (
    <Modal
      variant={ModalVariant.medium}
      isOpen
      onClose={onClose}
    >
      <ModalHeader title={`${t('dashboard.poolPopupTitle', { name: poolName })}${poolInfoSuffix}`} />
      <ModalBody>
      {poolPositions.length === 0 ? (
        <Content><Content component="p">{t('dashboard.noPositionInPool')}</Content></Content>
      ) : (
        <>
          <Table variant="compact" aria-label={`Positions ${poolName}`}>
            <Thead>
              <Tr>
                <Th>{t('common.ticker')}</Th>
                <Th>{t('positions.productName')}</Th>
                <Th modifier="nowrap">{t('positions.quantity')}</Th>
                <Th modifier="nowrap">{t('positions.lastPrice')}</Th>
                <Th modifier="nowrap">{t('positions.valueEur')}</Th>
                <Th modifier="nowrap">{t('positions.percentPool')}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {poolPositions.map((pos, idx) => (
                <Tr key={pos.ticker} style={{ backgroundColor: idx % 2 === 0 ? '#fff' : '#f5f5f5' }}>
                  <Td><strong><TickerLink ticker={pos.ticker} instrumentType={pos.instrument_type} onClick={onOpenComposition} /></strong></Td>
                  <Td>{pos.product_name}</Td>
                  <Td>{formatNumber(pos.quantity, { maximumFractionDigits: 4 })}</Td>
                  <Td>
                    {formatUnitPrice(pos.last_price, pos.currency || 'EUR')}
                    {pos.last_price_date && (
                      <div style={{ fontSize: '0.75rem', color: '#6A6E73' }}>{pos.last_price_date}</div>
                    )}
                  </Td>
                  <Td>{formatEUR(pos.value_eur)}</Td>
                  <Td>{
                    /* v8 ignore next -- @preserve */
                    poolTotal > 0 ? `${(pos.value_eur / poolTotal * 100).toFixed(1)} %` : '—'
                  }</Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
          {poolInfo && (
            <div style={{ marginTop: '1rem', fontSize: '0.85rem', color: '#6A6E73', display: 'flex', gap: '2rem' }}>
              <span>{t('common.target')} : <strong>{formatPct1(poolInfo.target_pct * 100)}</strong></span>
              <span>{t('common.current')} : <strong>{formatPct1(poolInfo.current_pct)}</strong></span>
              <span>{t('common.gap')} : <strong style={{ color: gapColor(poolInfo.gap_pct) }}>
                {signPrefix(poolInfo.gap_pct)}{formatPct1(poolInfo.gap_pct)}
              </strong></span>
            </div>
          )}
        </>
      )}
      </ModalBody>
    </Modal>
  );
}
