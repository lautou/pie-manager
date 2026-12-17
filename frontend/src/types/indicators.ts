// SPDX-License-Identifier: AGPL-3.0-or-later

export interface MacroRegionConfig {
  code: string;
  label: string;
  equity_ticker: string;
  bond_ticker: string;
  equity_label: string;
  bond_label: string;
}

export interface RatioIndicator {
  dates: string[];
  ratio: number[];
  moving_avg: number[];
  ma_years: number | null;
  status: 'above' | 'below' | null;
  latest_date: string | null;
  numerator_ticker: string | null;
  denominator_ticker: string | null;
  numerator_label: string | null;
  denominator_label: string | null;
}

export type MacroQuadrant = 'goldilocks' | 'overheating' | 'disinflationary_slowdown' | 'stagflation';

export interface QuadrantIndicator {
  quadrant: MacroQuadrant | null;
  growth_confidence: number | null;
  inflation_confidence: number | null;
  overall_confidence: number | null;
  growth_status: 'above' | 'below' | null;
  inflation_status: 'above' | 'below' | null;
  latest_date: string | null;
}

// Shared shape for both the country and sector performance bar charts — see
// PerformanceBarChart.tsx, which is generic over this single interface.
export interface PerformanceEntry {
  code: string;
  label: string;
  currency: string;
  perf_pct: number;
  latest_date: string;
  anchor_date: string;
  index_label: string;
}

// Shared shape for both the country and sector performance CRUD universes — field-for-field
// identical, kept as two distinct type names (rather than one shared name used directly)
// since call sites reference "country" vs "sector" for readability.
export interface IndexPerfConfig {
  code: string;
  label: string;
  index_ticker: string;
  currency: string;
  index_label: string;
}

export type CountryPerfConfig = IndexPerfConfig;
export type CountryPerformanceEntry = PerformanceEntry;

export type SectorPerfConfig = IndexPerfConfig;
export type SectorPerformanceEntry = PerformanceEntry;

export type BondPerfConfig = IndexPerfConfig;
export type BondPerformanceEntry = PerformanceEntry;

export interface EquityPremiumConfig {
  code: string;
  label: string;
  equity_ticker: string;
  bond_ticker: string;
  equity_label: string;
  bond_label: string;
}

// Deliberately NOT an alias of PerformanceEntry — a point-in-time snapshot (no anchor_date, no
// currency: both legs are same-country, same-currency dimensionless yields), not a
// trailing-window return. See PerformanceBarChart.tsx's PerformanceChartDatum for the shared
// shape this (and PerformanceEntry) map into before reaching the chart.
export interface EquityPremiumEntry {
  code: string;
  label: string;
  premium_pct: number;
  equity_yield_pct: number;
  bond_yield_pct: number;
  equity_label: string;
  bond_label: string;
  asof_date: string;
}
