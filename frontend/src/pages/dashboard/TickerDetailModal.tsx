// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Content, Modal, ModalBody, ModalHeader, ModalVariant } from '@patternfly/react-core';
import { formatEUR, formatPct1, formatUnitPrice, formatNumber } from '../../utils/format';
import type { Dashboard, Holding, PortfolioCapitalGains } from '../../types';
import TickerLink from '../../components/TickerLink';
import { signColor, signPrefix, unrealizedPvPct } from './dashboard.utils';
import './dashboard.css';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="dash-field-label">{label}</div>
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
        <div className="dash-detail-grid">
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
              <span className="dash-detail-share">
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
              <span className="dash-detail-date">{pos.last_price_date}</span>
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
            <span className="dash-pv-pct">
              ({signPrefix(pvPct)}{pvPct.toFixed(1)} %)
            </span>
          )}
        </strong>
      </Field>
    </>
  );
}
