// SPDX-License-Identifier: AGPL-3.0-or-later

export interface Product {
  ticker: string;
  name: string;
  category: string;
  instrument_type?: string | null;
  fee_type?: string | null;
  currency: string;
  isin?: string | null;
  notes?: string | null;
  is_ttf_eligible: boolean;
}
