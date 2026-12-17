// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@patternfly/react-core';
import { ExclamationTriangleIcon } from '@patternfly/react-icons';
import { Tr, Td } from '@patternfly/react-table';
import { formatEUR, formatPct1, formatPct2, formatUnitPrice, formatNativeCurrency, formatNumber } from '../../utils/format';
import { pvColor } from '../../utils/pv';
import { INSTRUMENT_TYPE_GOLD } from '../../utils/productConstants';
import type { Holding, TickerCapitalGains } from '../../types';
import TickerLink from '../../components/TickerLink';
import { PriceSourceBadge, StalePriceBadge } from '../../components/PriceBadges';
import { ui } from '../../theme/uiColors';
import { holdingRowFigures } from './poolHoldings.utils';

/** One position of a pool's holdings table. */
export default function HoldingRow({ holding: h, index, poolTotal, isStale, pvData, onTickerClick }: {
  holding: Holding;
  index: number;
  poolTotal: number;
  isStale: boolean;
  pvData: TickerCapitalGains | undefined;
  onTickerClick: (ticker: string) => void;
}) {
  const { t } = useTranslation();
  const { pctOfPool, currency, valueNative, unrealizedPv, pvPct } = holdingRowFigures(h, poolTotal, pvData);
  const isGold = h.instrument_type === INSTRUMENT_TYPE_GOLD;

  return (
    <Tr style={{ backgroundColor: index % 2 === 0 ? ui.background.primary : ui.background.secondary }}>
      <Td>
        <strong>
          <TickerLink ticker={h.ticker} instrumentType={h.instrument_type} onClick={onTickerClick} />
        </strong>
        <StalePriceBadge lastPriceDate={h.last_price_date} source={h.last_price_source} />
      </Td>
      <Td>{h.product_name}</Td>
      <Td>
        {isGold ? '—' : formatNumber(h.quantity, {
          maximumFractionDigits: 4,
        })}
      </Td>
      <Td>
        {isGold ? '—' : (
          <>
            {formatUnitPrice(h.last_price, currency)}
            {isStale && h.last_price_date && (
              <Tooltip content={t('holdings.priceNotUpdated')}>
                <div className="pt-stale-date">
                  <ExclamationTriangleIcon className="pt-stale-icon" />
                  {h.last_price_date}
                </div>
              </Tooltip>
            )}
          </>
        )}
      </Td>
      <Td>
        {formatEUR(h.value_eur)}
        {isGold && h.last_price_date && (
          <div className="pt-date-note">
            {h.last_price_date}
          </div>
        )}
      </Td>
      <Td>
        {valueNative != null
          ? formatNativeCurrency(valueNative, currency, 0)
          : '—'}
      </Td>
      <Td>{formatPct1(pctOfPool)}</Td>
      <Td><PriceSourceBadge source={h.last_price_source} /></Td>
      <Td>
        {unrealizedPv !== undefined
          ? <span className="pt-fw-500" style={{ color: pvColor(unrealizedPv) }}>
              {unrealizedPv > 0 ? '+' : ''}{formatEUR(unrealizedPv)}
            </span>
          : <span className="pt-subtle">—</span>}
      </Td>
      <Td>
        {pvPct !== undefined
          ? <span style={{ color: pvColor(pvPct) }}>
              {formatPct2(pvPct, true)}
            </span>
          : <span className="pt-subtle">—</span>}
      </Td>
    </Tr>
  );
}
