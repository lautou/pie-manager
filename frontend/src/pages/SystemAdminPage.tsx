// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { PageSection, PageSectionVariants, Content, ContentVariants } from '@patternfly/react-core';
import PriceSyncCard from './systemAdmin/PriceSyncCard';
import BackupRestoreCard from './systemAdmin/BackupRestoreCard';
import RecomputeSnapshotsCard from './systemAdmin/RecomputeSnapshotsCard';
import './admin.css';

// ── System Admin page ──────────────────────────────────────────────────────

export default function SystemAdminPage() {
  const { t } = useTranslation();

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <Content className="adm-page-heading">
        <Content component={ContentVariants.h1}>{t('systemAdmin.title')}</Content>
      </Content>

      {/* ── Synchronisation manuelle ── */}
      <PriceSyncCard />

      {/* ── Sauvegarde / Restauration ── */}
      <BackupRestoreCard />

      <RecomputeSnapshotsCard />
    </PageSection>
  );
}
