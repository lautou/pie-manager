// SPDX-License-Identifier: AGPL-3.0-or-later
// Data colours: what a chart series, legend bullet or swatch means (a pool, a strategy, a
// position, an account). They stay fixed hex values on purpose, so a chart keeps the colours
// the user recognises; interface colours are PatternFly tokens instead (theme/uiColors.ts).
// One definition per palette: import from here, never copy a palette into a component.

/** Fallback colour per pool name, used when the pool has no colour stored in the database. */
export const POOL_COLORS: Record<string, string> = {
  Asie:    '#0066CC',
  Energie: '#F0AB00',
  Or:      '#B8860B',
  Yen:     '#3E8635',
  Legacy:  '#8A8D90',
};

/** Lighter shades for the assets within each pool (dashboard treemap). */
export const POOL_LIGHT: Record<string, string[]> = {
  Asie:    ['#4394E5', '#6BA5E8', '#8FB9EB', '#B3CDF0', '#D3E3F7'],
  Energie: ['#F5BE40', '#F7CA60', '#F9D880', '#FBE5A0', '#FDF0C0'],
  Or:      ['#C8960C', '#D4A420', '#DEB240', '#E8C060', '#F0D080'],
  Yen:     ['#5BA347', '#75B263', '#8FC27F', '#A9D29B', '#C3E2B7'],
  Legacy:  ['#A0A3A8', '#B0B3B8', '#C0C3C8', '#D0D3D8'],
};

/** Colour of a pool, account or series with neither a stored nor a fallback colour. */
export const DEFAULT_SERIES_COLOR = '#6A6E73';

/** Default colour offered by the colour picker for a new pool or broker (stored in the DB). */
export const DEFAULT_ENTITY_COLOR = '#1890FF';

/** Fallback colour per account name, used when the broker has no colour stored. */
export const ACCOUNT_COLORS: Record<string, string> = {
  'BourseDirect PEA': '#0066CC',
  'Degiro':           '#F0AB00',
  'auCoffre.com':     '#B8860B',
  'Revolut':          '#3E8635',
  'IBKR':             '#8A8D90',
};

/** Offensive / defensive strategy series. */
export const STRATEGY_COLORS = { offensive: '#0066CC', defensive: '#3E8635' } as const;

/** The whole-portfolio (total) series. */
export const TOTAL_SERIES_COLOR = '#3E8635';

/** One colour per position, in order (performance index chart). */
export const HOLDING_COLORS: string[] = [
  '#0066CC', '#F0AB00', '#3E8635', '#C9190B', '#8481DD',
  '#009596', '#F4C145', '#EC7A08', '#A2D9D9', '#B2A3FF',
  '#EF9234', '#23511E', '#7D1007', '#004D63', '#8B8B00',
  '#C73600', '#519DE9', '#6EC664', '#BEF5CA', '#F9E0A2',
];

/** Slices of a pool's look-through allocation donut, in order. */
export const DONUT_COLORS: string[] = [
  '#0066CC', '#F0AB00', '#3E8635', '#8A8D90', '#C9190B',
  '#009596', '#6753AC', '#EC7A08', '#4CB140', '#003737', '#B8860B',
];

/** Macro indicator chart: the ratio and its moving average. */
export const RATIO_COLORS = { ratio: '#0066CC', movingAverage: '#F0AB00' } as const;

/** Performance bar chart: neutral bars, and gains / losses. */
export const BAR_COLORS = { neutral: '#0066CC', positive: '#3E8635', negative: '#C9190B' } as const;

/** Grid lines of the time-series charts (IndexChart, PatrimoineChart, RatioIndicatorChart). */
export const CHART_GRID_STROKE = '#d4d4d4';

/** Grid lines of the performance bar chart. */
export const BAR_GRID_STROKE = '#d2d2d2';
