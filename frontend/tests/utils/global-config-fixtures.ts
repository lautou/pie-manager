// SPDX-License-Identifier: AGPL-3.0-or-later
// Reference data shared by the GlobalConfigPage test files: the products and the five index
// universes (macro regions, market countries, sectors, equity premium, bonds) the page lists.
// Every GlobalConfigPage manager renders on the same page, which is why each universe below
// uses its own distinct codes.
import type {
  BondPerfConfig,
  CountryPerfConfig,
  EquityPremiumConfig,
  MacroRegionConfig,
  Product,
  SectorPerfConfig,
} from '../../src/types';
import { makeProduct } from './factories';

export const MOCK_PRODUCTS: Product[] = [
  makeProduct({ ticker: 'AAPL', name: 'Apple Inc', category: 'Actif', instrument_type: 'Action', currency: 'USD', is_ttf_eligible: false }),
  makeProduct({ ticker: 'OR', name: 'Or Physique', category: 'Actif', instrument_type: 'Or physique', currency: 'EUR', is_ttf_eligible: false }),
];

export const MOCK_REGIONS: MacroRegionConfig[] = [
  { code: 'us', label: 'États-Unis', equity_ticker: '^SPXEW', bond_ticker: 'GOVT', equity_label: 'S&P 500 Equal Weight', bond_label: 'Obligations Trésor américain' },
  { code: 'fr', label: 'France', equity_ticker: '^FCHI', bond_ticker: 'MTE.PA', equity_label: 'CAC 40', bond_label: 'Obligations zone euro' },
];

// Deliberately different codes from MOCK_REGIONS (us/fr) — both managers render on the
// same page, so a shared code would make e.g. getByRole('button', { name: /Modifier us/i })
// match two buttons at once.
export const MOCK_COUNTRIES: CountryPerfConfig[] = [
  { code: 'jp', label: 'Japon', index_ticker: '^N225', currency: 'JPY', index_label: 'Nikkei 225' },
  { code: 'gb', label: 'Royaume-Uni', index_ticker: '^FTSE', currency: 'GBP', index_label: 'FTSE 100' },
];

// Deliberately different codes from MOCK_REGIONS/MOCK_COUNTRIES (us/fr/jp/gb) — all three
// managers render on the same page, so a shared code would collide on aria-label queries.
export const MOCK_SECTORS: SectorPerfConfig[] = [
  { code: 'or', label: 'Or', index_ticker: 'GC=F', currency: 'USD', index_label: 'Or (COMEX)' },
  { code: 'petrole', label: 'Pétrole', index_ticker: 'CL=F', currency: 'USD', index_label: 'Pétrole (WTI)' },
];

// Deliberately different codes from MOCK_REGIONS/MOCK_COUNTRIES/MOCK_SECTORS (us/fr/jp/gb/or/
// petrole) — all four managers render on the same page, so a shared code would collide on
// aria-label queries (this is exactly the pitfall the "prime {code}" aria-label disambiguates
// against in the real component).
export const MOCK_EQUITY_PREMIUM_COUNTRIES: EquityPremiumConfig[] = [
  { code: 'de', label: 'Allemagne', equity_ticker: 'EWG', bond_ticker: 'EXX6.DE', equity_label: 'Actions allemandes (EWG)', bond_label: 'Bund (EXX6.DE)' },
  { code: 'ch', label: 'Suisse', equity_ticker: 'EWL', bond_ticker: 'CSBGC0.SW', equity_label: 'Actions suisses (EWL)', bond_label: 'Obligations suisses (CSBGC0.SW)' },
];

// Deliberately different codes from every other manager's mock data on this page (us/fr/jp/gb/
// or/petrole/de/ch/es) — all five managers render on the same page, so a shared code would
// collide on aria-label queries (see "obligation {code}"'s own disambiguation rule).
export const MOCK_BOND_COUNTRIES: BondPerfConfig[] = [
  { code: 'nz', label: 'Nouvelle-Zélande', index_ticker: 'NZGB.AX', currency: 'NZD', index_label: "Obligations d'État néo-zélandaises" },
  { code: 'kr', label: 'Corée du Sud', index_ticker: '148070.KS', currency: 'KRW', index_label: "Obligations d'État coréennes 10 ans" },
];
