// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, CardBody, CardTitle, Content, ContentVariants } from '@patternfly/react-core';
import { SyncAltIcon } from '@patternfly/react-icons';
import { useQueryClient } from '@tanstack/react-query';
import { refreshPrices, invalidateLiveData } from '../../api/queries';
import { useSyncStatus, formatSyncDateTime } from '../../hooks/useSyncStatus';
import { extractApiErrorMessage } from '../../utils/errors';
import { useUnmountSafeSchedule } from '../../hooks/useUnmountSafeSchedule';

/** Last price sync status and a button starting a manual one. */
export default function PriceSyncCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [isSyncing, setIsSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: syncStatus } = useSyncStatus();
  const schedule = useUnmountSafeSchedule();

  const handleManualSync = async () => {
    setIsSyncing(true);
    setError(null);
    try {
      await refreshPrices();
      // Give the worker a few seconds then refresh status + data
      schedule(() => {
        invalidateLiveData(qc);
        setIsSyncing(false);
      }, 4000);
    } catch (e: unknown) {
      setError(extractApiErrorMessage(e, t('error.generic')));
      setIsSyncing(false);
    }
  };

  return (
    <Card className="adm-card-narrow adm-card-gap">
      <CardTitle><SyncAltIcon className="adm-title-icon" />{t('systemAdmin.priceSyncTitle')}</CardTitle>
      <CardBody>
        <Content className="adm-card-intro">
          <Content component={ContentVariants.p}>
            {t('systemAdmin.priceSyncDescription')}
          </Content>
          {syncStatus && syncStatus.status !== 'never' && (
            <Content component={ContentVariants.small} className="adm-sync-meta">
              {t('syncBadge.lastSync', { time: formatSyncDateTime(syncStatus) })}
              {syncStatus.failed_tickers.length > 0 && (
                <span className="adm-sync-failed">
                  — {t('systemAdmin.syncFailedTickers', { tickers: syncStatus.failed_tickers.join(', ') })}
                </span>
              )}
            </Content>
          )}
        </Content>
        <Button
          variant="secondary"
          icon={<SyncAltIcon />}
          isLoading={isSyncing || syncStatus?.status === 'running'}
          isDisabled={isSyncing || syncStatus?.status === 'running'}
          onClick={handleManualSync}
        >
          {isSyncing || syncStatus?.status === 'running' ? t('syncBadge.syncing') : t('admin.syncNow')}
        </Button>
        {error && (
          <Alert variant="danger" isInline title={t('error.generic')} className="adm-alert-above">
            {error}
          </Alert>
        )}
      </CardBody>
    </Card>
  );
}
