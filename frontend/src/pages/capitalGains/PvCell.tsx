// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatEUR } from '../../utils/format';
import { pvColor } from '../../utils/pv';

/** A signed EUR gain, coloured by its sign. */
export default function PvCell({ val }: { val: number }) {
  return (
    <span className="pt-fw-500" style={{ color: pvColor(val) }}>
      {val > 0 ? '+' : ''}{formatEUR(val)}
    </span>
  );
}
