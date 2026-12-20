// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatEUR, formatPct1 } from '../../utils/format';
import { getPoolColor, poolShades } from '../../utils/poolColors';
import type { TreemapNode } from './dashboard.utils';
import './dashboard.css';

/** Custom recharts Treemap cell: a pool (depth 1) or one of its assets (depth 2). */
export default function TreemapContent(props: {
  x: number; y: number; width: number; height: number;
  name: string; value: number; depth: number; pool?: string; poolColor?: string; pct?: number; placeholder?: boolean;
  index: number; root?: { children?: TreemapNode[] };
}) {
  const { x, y, width, height, name, value, depth, pool, poolColor: propPoolColor, pct, index, placeholder } = props;
  if (width < 10 || height < 10) return null;

  const poolColor = propPoolColor ?? getPoolColor(pool ?? '');
  const shades = poolShades(poolColor);
  const fill = depth === 1 ? poolColor : shades[index % shades.length];
  const labelClass = depth === 1 ? 'dash-treemap-label dash-treemap-label--pool' : 'dash-treemap-label dash-treemap-label--asset';
  const fontSize = depth === 1 ? 13 : Math.max(9, Math.min(12, width / 8));

  return (
    <g>
      <rect
        x={x + 1} y={y + 1}
        width={width - 2} height={height - 2}
        rx={3}
        style={{ cursor: depth === 2 && !placeholder ? 'pointer' : 'default', fill }}
      />
      {width > 40 && height > 20 && (
        <>
          <text
            x={x + width / 2} y={y + height / 2 - (depth === 2 && height > 36 ? 8 : 0)}
            textAnchor="middle" dominantBaseline="middle"
            className={labelClass} fontSize={fontSize} fontWeight={depth === 1 ? 'bold' : 'normal'}
          >
            {width > 60 ? name : name.slice(0, Math.floor(width / 7))}
          </text>
          {depth === 2 && height > 36 && (
            <text
              x={x + width / 2} y={y + height / 2 + 10}
              textAnchor="middle" dominantBaseline="middle"
              className={labelClass} fontSize={Math.max(8, fontSize - 1)}
            >
              {pct !== undefined ? `${formatPct1(pct).replace(" %","")}` : formatEUR(value)}
            </text>
          )}
        </>
      )}
    </g>
  );
}
