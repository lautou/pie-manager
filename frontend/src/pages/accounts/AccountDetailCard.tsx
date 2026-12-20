// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardBody, CardTitle, Content, ContentVariants } from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, type SortByDirection } from '@patternfly/react-table';
import { formatEUR, formatCashBreakdown, formatSignedEUR } from '../../utils/format';
import PvCell from '../../components/PvCell';
import { useCapitalGains } from '../../api/queries';
import { applyColumnSort, type SortDir } from '../../hooks/useColumnSort';
import EtfCompositionModal from '../../components/EtfCompositionModal';
import type { AccountSummary } from '../../types';
import AccountPositionRow from './AccountPositionRow';
import { ACC_COL, accountPvTotal, buildCumpMap, getAccountColor, makePositionCompare } from './accounts.utils';

/** Account name, cash (with its wallets), securities, total and unrealized gain. */
function AccountCardTitle({ account, accountPV, hasPV }: {
  account: AccountSummary;
  accountPV: number;
  hasPV: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="pt-account-title">
      <span className="pt-bold">{account.name}</span>
      <span className="pt-account-meta">
        {t('accountsSummary.cashLabel')} : {formatEUR(account.cash_balance_eur)}
        {formatCashBreakdown(account.cash_balances) && ` (${formatCashBreakdown(account.cash_balances)})`}
        &nbsp;·&nbsp;
        {t('accountsSummary.securitiesLabel')} : {formatEUR(account.positions_value_eur)}
        &nbsp;·&nbsp;
        <strong className="pt-regular">
          {t('accountsSummary.totalLabel')} : {formatEUR(account.total_eur)}
        </strong>
        {hasPV && (
          <>
            &nbsp;·&nbsp;
            <PvCell
              val={accountPV}
              className="pt-fw-600"
              format={(v) => `${t('accountsSummary.pvLabel')} : ${formatSignedEUR(v)}`}
            />
          </>
        )}
      </span>
    </div>
  );
}

// ── Per-account card with its own CUMP (per account_id) ───────────────────────

export default function AccountDetailCard({
  account, portfolioId, accSortCol, accSortDir, accSortBy, onAccSort,
}: {
  account: AccountSummary;
  portfolioId: string;
  accSortCol: number;
  accSortDir: SortDir;
  accSortBy: { index: number; direction: SortByDirection };
  onAccSort: (event: React.MouseEvent, index: number, direction: SortByDirection) => void;
}) {
  const { t } = useTranslation();
  const [compositionTicker, setCompositionTicker] = useState<string | null>(null);
  // Per-account capital gains → per-account CUMP (not the global one)
  const { data: perAccountGains } = useCapitalGains(portfolioId, account.id);

  const cumpMap = buildCumpMap(perAccountGains?.tickers ?? []);
  const { accountPV, hasPV } = accountPvTotal(account.positions, cumpMap);

  return (
    <Card
      className="pt-mb-15"
      style={{ borderLeft: `4px solid ${getAccountColor(account)}` }}
    >
      <CardTitle>
        <AccountCardTitle account={account} accountPV={accountPV} hasPV={hasPV} />
      </CardTitle>
      <CardBody>
        {account.positions.length === 0 ? (
          <Content>
            <Content component={ContentVariants.p} className="pt-no-positions">
              {t('accountsSummary.noPositions')}
            </Content>
          </Content>
        ) : (
          <Table aria-label={`${t('holdings.table')} ${account.name}`} variant="compact">
            <Thead>
              <Tr>
                <Th sort={{ sortBy: accSortBy, onSort: onAccSort, columnIndex: ACC_COL.ticker }}>{t('common.ticker')}</Th>
                <Th sort={{ sortBy: accSortBy, onSort: onAccSort, columnIndex: ACC_COL.name }}>{t('positions.productName')}</Th>
                <Th modifier="nowrap">{t('common.quantity')}</Th>
                <Th modifier="nowrap">{t('positions.lastPrice')}</Th>
                <Th modifier="nowrap">{t('positions.valueNative')}</Th>
                <Th modifier="nowrap" sort={{ sortBy: accSortBy, onSort: onAccSort, columnIndex: ACC_COL.totalEur }}>{t('positions.valueEur')}</Th>
                <Th modifier="nowrap" sort={{ sortBy: accSortBy, onSort: onAccSort, columnIndex: ACC_COL.pvEur }}>{t('dashboard.unrealizedPV')}</Th>
                <Th modifier="nowrap" sort={{ sortBy: accSortBy, onSort: onAccSort, columnIndex: ACC_COL.pvPct }}>{t('accountsSummary.pvPct')}</Th>
                <Th modifier="nowrap">{t('accountsSummary.source')}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {applyColumnSort(account.positions, makePositionCompare(cumpMap), accSortCol, accSortDir).map((pos, idx) => (
                <AccountPositionRow
                  key={pos.ticker}
                  position={pos}
                  index={idx}
                  cump={cumpMap[pos.ticker]}
                  onTickerClick={setCompositionTicker}
                />
              ))}
            </Tbody>
          </Table>
        )}
      </CardBody>
      <EtfCompositionModal ticker={compositionTicker} onClose={() => setCompositionTicker(null)} />
    </Card>
  );
}
