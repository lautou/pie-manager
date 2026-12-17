// SPDX-License-Identifier: AGPL-3.0-or-later
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Card, CardBody, CardTitle,
  PageSection, PageSectionVariants,
  Content, ContentVariants, Title,
} from '@patternfly/react-core';
import AccountAssignmentManager from './admin/AccountAssignmentManager';
import PoolManager from './admin/PoolManager';
import './admin.css';

// ── Admin page ─────────────────────────────────────────────────────────────

export default function AdminPage() {
  const { t } = useTranslation();
  const { portfolioId: _portfolioId } = useParams<{ portfolioId: string }>();

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <Title headingLevel="h1" size="xl" className="adm-title">
        {t('admin.title')}
      </Title>

      {/* ── Comptes assignés à ce portefeuille ── */}
      <Card className="adm-card-wide adm-card-gap">
        <CardTitle>{t('admin.assignedAccounts')}</CardTitle>
        <CardBody>
          <Content className="adm-card-intro">
            <Content component={ContentVariants.p}>
              {t('admin.assignedAccountsDesc')}
            </Content>
          </Content>
          <AccountAssignmentManager portfolioId={_portfolioId!} />
        </CardBody>
      </Card>

      {/* ── Gestion des pools ── */}
      <Card className="adm-card-wide adm-card-gap">
        <CardTitle>{t('admin.poolManagement')}</CardTitle>
        <CardBody>
          <Content className="adm-card-intro">
            <Content component={ContentVariants.p}>
              {t('admin.poolManagementDesc')}
            </Content>
          </Content>
          <PoolManager portfolioId={_portfolioId!} />
        </CardBody>
      </Card>
    </PageSection>
  );
}
