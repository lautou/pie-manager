// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatSignedEUR } from '../utils/format';
import { pvColor } from '../utils/pv';

/**
 * A signed gain or loss coloured by its sign: green above zero, red below, neutral at zero.
 * An EUR amount by default ("+1 234,50 €"); pass `format` for another unit, e.g. a percentage.
 */
export default function PvCell({
  val, format = formatSignedEUR, className, as: Tag = 'span',
}: {
  val: number;
  format?: (val: number) => string;
  className?: string;
  as?: 'span' | 'strong' | 'div';
}) {
  return (
    <Tag className={className} style={{ color: pvColor(val) }}>
      {format(val)}
    </Tag>
  );
}
