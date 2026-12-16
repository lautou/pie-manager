// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import {
  Alert, Button, Card, CardBody, CardTitle,
  PageSection, PageSectionVariants,
  Progress, ProgressMeasureLocation,
  Content, ContentVariants,
} from '@patternfly/react-core';
import { DatabaseIcon, DownloadIcon, SyncAltIcon, UploadIcon } from '@patternfly/react-icons';
import { useQueryClient } from '@tanstack/react-query';
import FrDatePicker from '../components/FrDatePicker';
import ConfirmModal from '../components/ConfirmModal';
import {
  triggerRecompute, getTaskStatus, refreshPrices, restoreBackup, invalidateLiveData,
} from '../api/queries';
import { useSyncStatus, formatSyncDateTime } from '../hooks/useSyncStatus';
import { localDateStr } from '../utils/format';
import { extractApiErrorMessage } from '../utils/errors';
import type { TaskStatus } from '../api/queries';

const yesterday = () => localDateStr(-1);

// ── Product Management sub-component ──────────────────────────────────────

// ── GitHub Update section ──────────────────────────────────────────────────


// ── System Admin page ──────────────────────────────────────────────────────

export default function SystemAdminPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [startDate, setStartDate] = useState('2024-01-01');
  const [endDate, setEndDate] = useState(yesterday());
  const [taskStatus, setTaskStatus] = useState<TaskStatus | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  // Backup / Restore
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { data: syncStatus } = useSyncStatus();

  // Every delayed callback (task polling, post-sync refresh) goes through schedule(), so
  // leaving the page cancels them. Without this, a recompute poll kept rescheduling itself
  // forever after unmount (issue #180) — and in tests, past jsdom's own teardown.
  const mountedRef = useRef(true);
  const timersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    mountedRef.current = true;
    const timers = timersRef.current;
    return () => {
      mountedRef.current = false;
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);
  const schedule = (fn: () => void, ms: number) => {
    // An await that resolves after unmount (e.g. an in-flight status request) must not
    // start a new timer.
    if (!mountedRef.current) return;
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
  };

  const handleManualSync = async () => {
    setIsSyncing(true);
    try {
      await refreshPrices();
      // Give the worker a few seconds then refresh status + data
      schedule(() => {
        invalidateLiveData(qc);
        setIsSyncing(false);
      }, 4000);
    } catch {
      setIsSyncing(false);
    }
  };

  const handleBackup = async () => {
    setIsBackingUp(true);
    try {
      // Use a relative URL so the request goes through Nginx (which proxies
      // /api/ to the backend). WebKit2 intercepts the binary response via the
      // RESPONSE policy handler and saves it to ~/Downloads/.
      const filename = `pie_backup_${new Date().toISOString().slice(0, 10)}.dump`;
      const a = document.createElement('a');
      a.href = '/api/admin/backup';
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (e) {
      setRestoreMsg({ type: 'danger', text: t('admin.backup') + ' : ' + String(e) });
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleRestoreFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPendingRestoreFile(file);
  };

  const handleCancelRestore = () => {
    setPendingRestoreFile(null);
    // The file input is always mounted while the restore modal is open; the check is for TypeScript.
    /* v8 ignore next -- @preserve */
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleConfirmRestore = async () => {
    // The confirm modal is only open (and its button only clickable) while pendingRestoreFile is set.
    const file = pendingRestoreFile!;
    setPendingRestoreFile(null);
    setIsRestoring(true);
    setRestoreMsg(null);
    try {
      await restoreBackup(file);
      setRestoreMsg({ type: 'success', text: t('systemAdmin.restoreSuccess') });
    } catch (err) {
      setRestoreMsg({ type: 'danger', text: extractApiErrorMessage(err, String(err)) });
    } finally {
      setIsRestoring(false);
      // The page may have unmounted while the restore ran.
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRun = async () => {
    setError(null);
    setTaskStatus(null);
    setIsRunning(true);

    try {
      const taskId = await triggerRecompute(startDate, endDate);
      // Poll every 2 seconds
      const poll = async () => {
        const status = await getTaskStatus(taskId);
        setTaskStatus(status);
        if (status.state === 'PROGRESS' || status.state === 'PENDING') {
          schedule(poll, 2000);
        } else {
          setIsRunning(false);
        }
      };
      schedule(poll, 1000);
    } catch (e: unknown) {
      setError(extractApiErrorMessage(e, t('error.generic')));
      setIsRunning(false);
    }
  };

  const pct = taskStatus?.total
    ? Math.round((taskStatus.current / taskStatus.total) * 100)
    : 0;

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <Content style={{ marginBottom: '1.5rem' }}>
        <Content component={ContentVariants.h1}>{t('systemAdmin.title')}</Content>
      </Content>

      {/* ── Synchronisation manuelle ── */}
      <Card style={{ maxWidth: 640, marginBottom: '1.5rem' }}>
        <CardTitle><SyncAltIcon style={{ marginRight: '0.5rem' }} />{t('systemAdmin.priceSyncTitle')}</CardTitle>
        <CardBody>
          <Content style={{ marginBottom: '1rem' }}>
            <Content component={ContentVariants.p}>
              {t('systemAdmin.priceSyncDescription')}
            </Content>
            {syncStatus && syncStatus.status !== 'never' && (
              <Content component={ContentVariants.small} style={{ color: '#6A6E73' }}>
                {t('syncBadge.lastSync', { time: formatSyncDateTime(syncStatus) })}
                {syncStatus.failed_tickers.length > 0 && (
                  <span style={{ color: '#E65100', marginLeft: '0.5rem' }}>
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
        </CardBody>
      </Card>

      {/* ── Sauvegarde / Restauration ── */}
      <Card style={{ maxWidth: 640, marginBottom: '1.5rem' }}>
        <CardTitle><DatabaseIcon style={{ marginRight: '0.5rem' }} />{t('admin.backup')}</CardTitle>
        <CardBody>
          <Content style={{ marginBottom: '1rem' }}>
            <Content component={ContentVariants.p}>
              <Trans i18nKey="systemAdmin.backupDescription" components={{ strong: <strong /> }} />
            </Content>
          </Content>

          <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <Button
              variant="primary"
              icon={<DownloadIcon />}
              isLoading={isBackingUp}
              isDisabled={isBackingUp}
              onClick={handleBackup}
            >
              {t('admin.backupDownload')}
            </Button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".dump"
              style={{ display: 'none' }}
              onChange={handleRestoreFile}
            />
            <Button
              variant="danger"
              icon={<UploadIcon />}
              isLoading={isRestoring}
              isDisabled={isRestoring}
              onClick={() => fileInputRef.current?.click()}
            >
              {t('admin.restore')}
            </Button>
          </div>

          {restoreMsg && (
            <Alert
              variant={restoreMsg.type}
              isInline
              title={restoreMsg.type === 'success' ? t('admin.restore') : t('error.generic')}
              style={{ marginTop: '1rem' }}
            >
              {restoreMsg.text}
            </Alert>
          )}
        </CardBody>
      </Card>

      <ConfirmModal
        isOpen={!!pendingRestoreFile}
        title={t('admin.restore')}
        message={[
          t('systemAdmin.restoreConfirm', { file: pendingRestoreFile?.name ?? '' }),
          t('systemAdmin.restoreWarning'),
        ]}
        confirmLabel={t('common.confirm')}
        isLoading={isRestoring}
        onConfirm={handleConfirmRestore}
        onCancel={handleCancelRestore}
      />

      <Card style={{ maxWidth: 640 }}>
        <CardTitle>{t('admin.regenerateSnapshots')}</CardTitle>
        <CardBody>
          <Content style={{ marginBottom: '1rem' }}>
            <Content component={ContentVariants.p}>
              {t('systemAdmin.recomputeDescription')}
            </Content>
          </Content>

          <Alert
            variant="info"
            isInline
            title={t('systemAdmin.goldNoteTitle')}
            style={{ marginBottom: '1rem' }}
          >
            {t('systemAdmin.goldNote')}
          </Alert>

          <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-end', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
            <div>
              <div style={{ marginBottom: '0.25rem', fontSize: '0.85rem', fontWeight: 600 }}>{t('admin.from')}</div>
              <FrDatePicker value={startDate} onChange={setStartDate} />
            </div>
            <div>
              <div style={{ marginBottom: '0.25rem', fontSize: '0.85rem', fontWeight: 600 }}>
                {t('admin.to')}
              </div>
              <FrDatePicker
                value={endDate}
                onChange={(iso) => {
                  if (iso <= yesterday()) setEndDate(iso);
                }}
              />
            </div>
            <Button
              variant="primary"
              icon={<SyncAltIcon />}
              isLoading={isRunning}
              isDisabled={isRunning || !startDate || !endDate}
              onClick={handleRun}
            >
              {isRunning ? t('common.loading') : t('admin.runRecompute')}
            </Button>
          </div>

          {error && (
            <Alert variant="danger" isInline title={t('error.generic')} style={{ marginBottom: '1rem' }}>
              {error}
            </Alert>
          )}

          {taskStatus && (
            <div>
              {(taskStatus.state === 'PENDING' || taskStatus.state === 'PROGRESS') && (
                <>
                  <div style={{ marginBottom: '0.5rem', fontSize: '0.85rem', color: '#6A6E73' }}>
                    {taskStatus.state === 'PENDING'
                      ? t('systemAdmin.taskPending')
                      : (() => {
                          const d = taskStatus.date ?? '';
                          return t('systemAdmin.taskProgress', { date: d, current: taskStatus.current, total: taskStatus.total });
                        })()}
                  </div>
                  <Progress
                    value={pct}
                    measureLocation={ProgressMeasureLocation.outside}
                    aria-label={t('systemAdmin.progressAria')}
                  />
                </>
              )}
              {taskStatus.state === 'SUCCESS' && (
                <Alert variant="success" isInline title={t('admin.snapshotsRegenerated')} />
              )}
              {taskStatus.state === 'FAILURE' && (
                <Alert variant="danger" isInline title={t('systemAdmin.taskError', { error: taskStatus.error })} />
              )}
            </div>
          )}
        </CardBody>
      </Card>
    </PageSection>
  );
}
