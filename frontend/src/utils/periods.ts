// SPDX-License-Identifier: AGPL-3.0-or-later
// The preset periods (1M ... MAX) every zoomable chart and period-return grid shares, and the
// date arithmetic behind them. Dates are local calendar days throughout.

export const PERIODS = ['1M', '3M', '1Y', 'YTD', '5Y', '10Y', 'MAX'] as const;
export type Period = typeof PERIODS[number];

/** A 'YYYY-MM-DD' date at local midnight (`new Date('YYYY-MM-DD')` is UTC midnight). */
export function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Today at local midnight. */
export function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Start of `period` counted back from `refDate`, or null for MAX (the whole history). */
export function periodStart(period: Period, refDate: Date): Date | null {
  const d = new Date(refDate);
  switch (period) {
    case '1M': d.setMonth(d.getMonth() - 1); return d;
    case '3M': d.setMonth(d.getMonth() - 3); return d;
    case '1Y': d.setFullYear(d.getFullYear() - 1); return d;
    case 'YTD': return new Date(refDate.getFullYear(), 0, 1);
    case '5Y': d.setFullYear(d.getFullYear() - 5); return d;
    case '10Y': d.setFullYear(d.getFullYear() - 10); return d;
    case 'MAX': return null;
  }
}

/** The [start, end] range of `period` ending on `end`; undefined for MAX. */
export function periodDateRange(period: Period, end: Date): [Date, Date] | undefined {
  const start = periodStart(period, end);
  return start ? [start, end] : undefined;
}

/** The zoom domain a time-scale preset gives a chart, ending today; undefined for MAX. */
export function scaleToDateRange(period: Period): { x: [Date, Date] } | undefined {
  const range = periodDateRange(period, startOfToday());
  return range && { x: range };
}
