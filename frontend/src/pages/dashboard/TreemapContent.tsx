// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatEUR, formatPct1 } from '../../utils/format';
import { DEFAULT_SERIES_COLOR, POOL_COLORS, POOL_LIGHT } from '../../theme/chartPalette';
import { ui } from '../../theme/uiColors';
import type { TreemapNode } from './dashboard.utils';
import './dashboard.css';

/** Custom recharts Treemap cell: a pool (depth 1) or one of its assets (depth 2). */
export default function TreemapContent(props: {
  x: number; y: number; width: number; height: number;
  name: string; value: number; depth: number; pool?: string; poolColor?: string; pct?: number;
  index: number; root?: { children?: TreemapNode[] };
}) {
  const { x, y, width, height, name, value, depth, pool, poolColor: propPoolColor, pct, index } = props;
  if (width < 10 || height < 10) return null;

  const poolColor = propPoolColor ?? (pool ? (POOL_COLORS[pool] ?? DEFAULT_SERIES_COLOR) : DEFAULT_SERIES_COLOR);
  const lightColors = pool ? (POOL_LIGHT[pool] ?? [ui.text.subtle]) : [ui.text.subtle];
  const fill = depth === 1 ? poolColor : lightColors[index % lightColors.length];
  const labelClass = depth === 1 ? 'dash-treemap-label dash-treemap-label--pool' : 'dash-treemap-label dash-treemap-label--asset';
  const fontSize = depth === 1 ? 13 : Math.max(9, Math.min(12, width / 8));

  return (
    <g>
      <rect
        x={x + 1} y={y + 1}
        width={width - 2} height={height - 2}
        rx={3}
        style={{ cursor: depth === 2 ? 'pointer' : 'default', fill }}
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
