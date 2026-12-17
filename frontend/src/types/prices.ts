// SPDX-License-Identifier: AGPL-3.0-or-later

export interface AssetPrice {
  id: number;
  ticker: string;
  date: string;
  price: number;
  currency: string;
  source: string;
}

export interface CreatePricePayload {
  ticker: string;
  date: string;
  price: number;
  currency: string;
  source: string;
}
