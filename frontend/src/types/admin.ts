// SPDX-License-Identifier: AGPL-3.0-or-later

export interface SyncStatus {
  status: 'never' | 'running' | 'success' | 'partial' | 'failed';
  started_at: string | null;
  finished_at: string | null;
  total_tickers: number;
  succeeded: number;
  failed_tickers: string[];
}
