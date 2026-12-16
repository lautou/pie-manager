// SPDX-License-Identifier: AGPL-3.0-or-later
import { formatEUR, formatPct1 } from '../../utils/format';
import { DEFAULT_POOL_COLOR, POOL_COLORS, POOL_LIGHT, type TreemapNode } from './dashboard.utils';

/** Custom recharts Treemap cell: a pool (depth 1) or one of its assets (depth 2). */
export default function TreemapContent(props: {
  x: number; y: number; width: number; height: number;
  name: string; value: number; depth: number; pool?: string; poolColor?: string; pct?: number;
  index: number; root?: { children?: TreemapNode[] };
}) {
  const { x, y, width, height, name, value, depth, pool, poolColor: propPoolColor, pct, index } = props;
  /* v8 ignore next -- @preserve */
  if (width < 10 || height < 10) return null;

  /* v8 ignore next -- @preserve */
  const poolColor = propPoolColor ?? (pool ? (POOL_COLORS[pool] ?? DEFAULT_POOL_COLOR) : DEFAULT_POOL_COLOR);
  /* v8 ignore next -- @preserve */
  const lightColors = pool ? (POOL_LIGHT[pool] ?? ['#AAA']) : ['#AAA'];
  const fill = depth === 1 ? poolColor : lightColors[index % lightColors.length];
  const textColor = depth === 1 ? '#fff' : '#222';
  const fontSize = depth === 1 ? 13 : Math.max(9, Math.min(12, width / 8));

  return (
    <g>
      <rect
        x={x + 1} y={y + 1}
        width={width - 2} height={height - 2}
        fill={fill}
        rx={3}
        style={{ cursor: depth === 2 ? 'pointer' : 'default' }}
      />
      {width > 40 && height > 20 && (
        <>
          <text
            x={x + width / 2} y={y + height / 2 - (depth === 2 && height > 36 ? 8 : 0)}
            textAnchor="middle" dominantBaseline="middle"
            fill={textColor} fontSize={fontSize} fontWeight={depth === 1 ? 'bold' : 'normal'}
            style={{ pointerEvents: 'none' }}
          >
            {/* v8 ignore next -- @preserve */}
            {width > 60 ? name : name.slice(0, Math.floor(width / 7))}
          </text>
          {depth === 2 && height > 36 && (
            <text
              x={x + width / 2} y={y + height / 2 + 10}
              textAnchor="middle" dominantBaseline="middle"
              fill={textColor} fontSize={Math.max(8, fontSize - 1)}
              style={{ pointerEvents: 'none' }}
            >
              {/* v8 ignore next -- @preserve */}
              {pct !== undefined ? `${formatPct1(pct).replace(" %","")}` : formatEUR(value)}
            </text>
          )}
        </>
      )}
    </g>
  );
}
