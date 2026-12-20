// SPDX-License-Identifier: AGPL-3.0-or-later
import { Tr, Td } from '@patternfly/react-table';
import { formatEUR, formatPct2, formatUnitPrice, formatNativeCurrency, formatNumber } from '../../utils/format';
import { pvColor } from '../../utils/pv';
import { INSTRUMENT_TYPE_GOLD } from '../../utils/productConstants';
import TickerLink from '../../components/TickerLink';
import { PriceSourceBadge, StalePriceBadge } from '../../components/PriceBadges';
import type { AccountPosition } from '../../types';
import { ui } from '../../theme/uiColors';
import { nativePositionValue } from '../../utils/positionValue';
import { computePV } from './accounts.utils';

/** One position of an account's detail table, with its unrealized gain at the account's CUMP. */
export default function AccountPositionRow({ position: pos, index, cump, onTickerClick }: {
  position: AccountPosition;
  index: number;
  cump: number | undefined;
  onTickerClick: (ticker: string) => void;
}) {
  const pv = computePV(pos, cump);
  // A position with no recorded currency is shown as EUR in every column, like HoldingRow.
  const currency = pos.currency || 'EUR';
  const nativeValue = nativePositionValue(pos, currency);
  return (
    <Tr style={{ backgroundColor: index % 2 === 0 ? ui.background.primary : ui.background.secondary }}>
      <Td className="pt-cell-ticker">
        <strong>
          <TickerLink ticker={pos.ticker} instrumentType={pos.instrument_type} onClick={onTickerClick} />
        </strong>
        <StalePriceBadge lastPriceDate={pos.last_price_date} source={pos.last_price_source} />
      </Td>
      <Td>{pos.product_name}</Td>
      <Td>
        {pos.instrument_type === INSTRUMENT_TYPE_GOLD
          ? '—'
          : formatNumber(pos.quantity, { maximumFractionDigits: 4 })}
      </Td>
      <Td>
        {pos.instrument_type === INSTRUMENT_TYPE_GOLD ? '—' : (
          formatUnitPrice(pos.last_price, currency)
        )}
      </Td>
      <Td>
        {nativeValue !== null ? formatNativeCurrency(nativeValue, currency, 0) : '—'}
      </Td>
      <Td>
        {formatEUR(pos.value_eur)}
        {pos.instrument_type === INSTRUMENT_TYPE_GOLD && pos.last_price_date && (
          <div className="pt-small-note">
            {pos.last_price_date}
          </div>
        )}
      </Td>
      <Td>
        {pv !== null ? (
          <span className="pt-fw-500" style={{ color: pvColor(pv.pvEur) }}>
            {pv.pvEur > 0 ? '+' : ''}{formatEUR(pv.pvEur)}
          </span>
        ) : <span className="pt-subtle">—</span>}
      </Td>
      <Td>
        {pv !== null ? (
          <span style={{ color: pvColor(pv.pvPct) }}>
            {formatPct2(pv.pvPct, true)}
          </span>
        ) : <span className="pt-subtle">—</span>}
      </Td>
      <Td>
        <PriceSourceBadge source={pos.last_price_source} />
      </Td>
    </Tr>
  );
}
