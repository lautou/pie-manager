// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Alert, Progress, ProgressMeasureLocation } from '@patternfly/react-core';
import type { TaskStatus } from '../../api/queries';

/** Completion percentage of a recompute task, 0 while its total is unknown. */
export function taskProgressPct(taskStatus: TaskStatus): number {
  return taskStatus.total
    ? Math.round((taskStatus.current / taskStatus.total) * 100)
    : 0;
}

/** Progress of the running recompute task, then its success or failure. */
export default function RecomputeTaskStatus({ taskStatus }: { taskStatus: TaskStatus }) {
  const { t } = useTranslation();
  const pct = taskProgressPct(taskStatus);
  return (
    <div>
      {(taskStatus.state === 'PENDING' || taskStatus.state === 'PROGRESS') && (
        <>
          <div className="adm-progress-text">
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
  );
}
