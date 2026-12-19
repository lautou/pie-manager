// SPDX-License-Identifier: AGPL-3.0-or-later
// A pool's colour as the user set it (Configuration portefeuille), falling back to the built-in
// palette for a pool with no stored colour. Every chart that colours a pool goes through here,
// so a colour change shows everywhere at once.
import { DEFAULT_SERIES_COLOR, POOL_COLORS } from '../theme/chartPalette';

type PoolWithColor = { name: string; color?: string | null };

/** The stored colour of pool `name`, else its fallback colour, else the default series colour. */
export function getPoolColor(name: string, pools?: PoolWithColor[]): string {
  const pool = pools?.find((p) => p.name === name);
  return pool?.color ?? POOL_COLORS[name] ?? DEFAULT_SERIES_COLOR;
}

/** Pool name → colour, for every name in `names`. */
export function poolColorMap(names: string[], pools?: PoolWithColor[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, getPoolColor(name, pools)]));
}

/** How far each asset shade is mixed towards white, lightest last. */
const SHADE_TINTS = [0.3, 0.42, 0.55, 0.68, 0.8];

/** The red, green and blue channels of a `#rgb` or `#rrggbb` colour, or null for anything else. */
function hexChannels(color: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/**
 * Lighter shades of a pool colour, for its assets (dashboard treemap). A colour that isn't a hex
 * value (e.g. a CSS name typed through the API) is returned as its only shade.
 */
export function poolShades(color: string): string[] {
  const rgb = hexChannels(color);
  if (!rgb) return [color];
  return SHADE_TINTS.map((tint) =>
    '#' + rgb.map((c) => Math.round(c + (255 - c) * tint).toString(16).padStart(2, '0')).join('').toUpperCase());
}
