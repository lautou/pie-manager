// SPDX-License-Identifier: AGPL-3.0-or-later
import { useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Alert, Button, Card, CardBody, CardTitle, Content, ContentVariants } from '@patternfly/react-core';
import { DatabaseIcon, DownloadIcon, UploadIcon } from '@patternfly/react-icons';
import ConfirmModal from '../../components/ConfirmModal';
import { useRestoreBackup } from '../../api/queries';
import { extractApiErrorMessage } from '../../utils/errors';

/** Database backup download, and restore from a .dump file after a confirmation. */
export default function BackupRestoreCard() {
  const { t } = useTranslation();
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Refreshes every cached screen once the restore succeeds.
  const restoreBackup = useRestoreBackup();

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

  return (
    <>
      <Card className="adm-card-narrow adm-card-gap">
        <CardTitle><DatabaseIcon className="adm-title-icon" />{t('admin.backup')}</CardTitle>
        <CardBody>
          <Content className="adm-card-intro">
            <Content component={ContentVariants.p}>
              <Trans i18nKey="systemAdmin.backupDescription" components={{ strong: <strong /> }} />
            </Content>
          </Content>

          <div className="adm-button-row">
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
              className="adm-hidden-input"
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
              className="adm-alert-above"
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
    </>
  );
}
