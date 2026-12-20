// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, CardBody, CardTitle, Content, ContentVariants } from '@patternfly/react-core';
import { SyncAltIcon } from '@patternfly/react-icons';
import FrDatePicker from '../../components/FrDatePicker';
import { triggerRecompute, getTaskStatus, useSnapshotsRecomputed } from '../../api/queries';
import type { TaskStatus } from '../../api/queries';
import { localDateStr } from '../../utils/format';
import { extractApiErrorMessage } from '../../utils/errors';
import { useUnmountSafeSchedule } from '../../hooks/useUnmountSafeSchedule';
import RecomputeTaskStatus from './RecomputeTaskStatus';

const yesterday = () => localDateStr(-1);

/** Snapshot regeneration over a date range, polling the background task until it ends. */
export default function RecomputeSnapshotsCard() {
  const { t } = useTranslation();
  const [startDate, setStartDate] = useState('2024-01-01');
  const [endDate, setEndDate] = useState(yesterday());
  const [taskStatus, setTaskStatus] = useState<TaskStatus | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const schedule = useUnmountSafeSchedule();
  const onRecomputed = useSnapshotsRecomputed();

  const handleRun = async () => {
    setError(null);
    setTaskStatus(null);
    setIsRunning(true);

    try {
      const taskId = await triggerRecompute(startDate, endDate);
      // Poll every 2 seconds
      const poll = async () => {
        let status: TaskStatus;
        try {
          status = await getTaskStatus(taskId);
        } catch (e: unknown) {
          // A failed status request ends the run instead of leaving the button busy forever.
          setError(extractApiErrorMessage(e, t('error.generic')));
          setIsRunning(false);
          return;
        }
        setTaskStatus(status);
        if (status.state === 'PROGRESS' || status.state === 'PENDING') {
          schedule(poll, 2000);
        } else {
          setIsRunning(false);
          if (status.state === 'SUCCESS') onRecomputed();
        }
      };
      schedule(poll, 1000);
    } catch (e: unknown) {
      setError(extractApiErrorMessage(e, t('error.generic')));
      setIsRunning(false);
    }
  };

  return (
    <Card className="adm-card-narrow">
      <CardTitle>{t('admin.regenerateSnapshots')}</CardTitle>
      <CardBody>
        <Content className="adm-card-intro">
          <Content component={ContentVariants.p}>
            {t('systemAdmin.recomputeDescription')}
          </Content>
        </Content>

        <Alert
          variant="info"
          isInline
          title={t('systemAdmin.goldNoteTitle')}
          className="adm-alert-below-lg"
        >
          {t('systemAdmin.goldNote')}
        </Alert>

        <div className="adm-date-row">
          <div>
            <div className="adm-field-label">{t('admin.from')}</div>
            <FrDatePicker value={startDate} onChange={setStartDate} />
          </div>
          <div>
            <div className="adm-field-label">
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
          <Alert variant="danger" isInline title={t('error.generic')} className="adm-alert-below-lg">
            {error}
          </Alert>
        )}

        {taskStatus && <RecomputeTaskStatus taskStatus={taskStatus} />}
      </CardBody>
    </Card>
  );
}
