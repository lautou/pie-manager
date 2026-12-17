// SPDX-License-Identifier: AGPL-3.0-or-later
import { useIsFetching } from '@tanstack/react-query';
import { Spinner } from '@patternfly/react-core';
import { useTranslation } from 'react-i18next';
import { qk } from '../api/queryKeys';
import './common.css';

// Background polling queries that run silently on their own interval —
// they should not trigger the visible refresh banner.
const BACKGROUND_QUERY_KEYS = new Set([
  qk.githubUpdateStatus(), qk.syncStatus(), qk.macroSyncStatus(), qk.countryPerfSyncStatus(),
  qk.sectorPerfSyncStatus(), qk.equityPremiumSyncStatus(), qk.bondPerfSyncStatus(),
].map((key) => key[0]));

export default function RefreshBanner() {
  const { t } = useTranslation();
  const isFetching = useIsFetching({
    predicate: (query) => !BACKGROUND_QUERY_KEYS.has(query.queryKey[0] as string),
  });
  if (!isFetching) return null;

  return (
    <div className="cmn-refresh-banner">
      <Spinner size="sm" />
      {t('refreshBanner.newDataAvailable')}
    </div>
  );
}
