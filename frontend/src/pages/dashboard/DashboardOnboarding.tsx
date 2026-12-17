// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
	Button,
	EmptyState,
	EmptyStateBody,
	PageSection,
	PageSectionVariants,
	Title
} from '@patternfly/react-core';
import { CogIcon, ImportIcon } from '@patternfly/react-icons';
import './dashboard.css';

/** Empty state shown while the portfolio has no pool yet: points to configuration and import. */
export default function DashboardOnboarding({ portfolioId }: { portfolioId: string | undefined }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <EmptyState titleText={<Title headingLevel="h2" size="lg">{t('dashboard.onboardingTitle')}</Title>}>
        <EmptyStateBody>
          {t('dashboard.onboardingBody')}
        </EmptyStateBody>
        <Button variant="primary" icon={<CogIcon />}
          onClick={() => navigate(`/portfolio/${portfolioId}/admin`)}>
          {t('dashboard.onboardingConfigureButton')}
        </Button>
        <div className="dash-onboarding-import">
          <Button variant="link" icon={<ImportIcon />}
            onClick={() => navigate(`/portfolio/${portfolioId}/import`)}>
            {t('dashboard.onboardingImportButton')}
          </Button>
        </div>
      </EmptyState>
    </PageSection>
  );
}
