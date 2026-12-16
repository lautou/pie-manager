// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Content, Modal, ModalBody, ModalHeader, ModalVariant } from '@patternfly/react-core';
import { formatEUR, formatPct1, formatUnitPrice, formatNumber } from '../../utils/format';
import type { Dashboard, Holding, PortfolioCapitalGains } from '../../types';
import TickerLink from '../../components/TickerLink';
import { signColor, signPrefix, unrealizedPvPct } from './dashboard.utils';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div style={{ color: '#6A6E73', fontSize: '0.78rem', marginBottom: 2 }}>{label}</div>
      {children}
    </div>
  );
}

/** Popup detailing one position (opened from the treemap): value, quantity, price, CUMP, gain. */
export default function TickerDetailModal({
  ticker,
  holdings,
  dashboard,
  capitalGains,
  onClose,
  onOpenComposition,
}: {
  ticker: string;
  holdings: Holding[] | undefined;
  dashboard: Dashboard;
  capitalGains: PortfolioCapitalGains | undefined;
  onClose: () => void;
  onOpenComposition: (ticker: string) => void;
}) {
  const { t } = useTranslation();
  /* v8 ignore next -- @preserve */
  const pos = (holdings ?? []).find(p => p.ticker === ticker);
  const gains = capitalGains?.tickers.find(g => g.ticker === ticker);
  const poolInfo = pos?.pool_name ? dashboard.pools.find(p => p.name === pos.pool_name) : undefined;

  return (
    <Modal
      variant={ModalVariant.small}
      isOpen
      onClose={onClose}
    >
      <ModalHeader title={`${t('dashboard.tickerPopupTitle', { ticker })}${pos ? ` — ${pos.product_name}` : ''}`} />
      <ModalBody>
      {!pos ? (
        <Content><Content component="p">{t('error.notFound')}</Content></Content>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem 2rem', fontSize: '0.9rem' }}>
          <Field label={t('common.ticker')}>
            <strong><TickerLink ticker={pos.ticker} instrumentType={pos.instrument_type} onClick={onOpenComposition} /></strong>
          </Field>
          <Field label={t('common.pool')}>
            <strong>{pos.pool_name ?? '—'}{poolInfo ? ` (${poolInfo.strategy})` : ''}</strong>
          </Field>
          <Field label={t('positions.valueEur')}>
            <strong>{formatEUR(pos.value_eur)}</strong>
            {/* Share of invested assets, never of the total portfolio (see CLAUDE.md). */}
            {dashboard.invested_eur > 0 && (
              <span style={{ marginLeft: 6, color: '#6A6E73', fontSize: '0.82rem' }}>
                ({formatPct1(pos.value_eur / dashboard.invested_eur * 100)} {t('dashboard.ofInvested')})
              </span>
            )}
          </Field>
          <Field label={t('common.quantity')}>
            <strong>{formatNumber(pos.quantity, { maximumFractionDigits: 6 })}</strong>
          </Field>
          <Field label={t('positions.lastPrice')}>
            <strong>{formatUnitPrice(pos.last_price, pos.currency || 'EUR')}</strong>
            {pos.last_price_date && (
              <span style={{ marginLeft: 4, color: '#6A6E73', fontSize: '0.78rem' }}>{pos.last_price_date}</span>
            )}
          </Field>
          {gains && (
            <GainFields
              cump={gains.cump}
              unrealizedPv={gains.unrealized_pv}
              pvPct={unrealizedPvPct(gains.unrealized_pv, gains.cost_basis_eur)}
            />
          )}
        </div>
      )}
      </ModalBody>
    </Modal>
  );
}

function GainFields({ cump, unrealizedPv, pvPct }: { cump: number; unrealizedPv: number; pvPct: number | null }) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('dashboard.cumpLabel')}>
        <strong>{formatUnitPrice(cump, 'EUR')}</strong>
      </Field>
      <Field label={t('dashboard.unrealizedPV')}>
        <strong style={{ color: signColor(unrealizedPv) }}>
          {signPrefix(unrealizedPv)}{formatEUR(unrealizedPv)}
          {pvPct !== null && (
            <span style={{ marginLeft: 4, fontSize: '0.82rem' }}>
              ({signPrefix(pvPct)}{pvPct.toFixed(1)} %)
            </span>
          )}
        </strong>
      </Field>
    </>
  );
}
