// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@patternfly/react-core';
import { CogIcon } from '@patternfly/react-icons';
import { useAllBrokers, useUpdateBrokerPortfolios } from '../../api/queries';
import type { Broker } from '../../types';
import { DEFAULT_SERIES_COLOR } from '../../theme/chartPalette';
import { extractApiErrorMessage } from '../../utils/errors';

/** Checkboxes assigning each broker account to this portfolio (or not). */
export default function AccountAssignmentManager({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // (Un)linking creates or deletes the account and its wallets: refreshes every broker-dependent screen.
  const updateBrokerPortfoliosAPI = useUpdateBrokerPortfolios();
  const { data: allAccounts = [], isLoading } = useAllBrokers();
  const pid = Number(portfolioId);
  const [saving, setSaving] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isAssigned = (acc: Broker) => acc.portfolio_ids.includes(pid);

  const toggle = async (acc: Broker) => {
    setSaving(acc.id);
    const newIds = isAssigned(acc)
      ? acc.portfolio_ids.filter(x => x !== pid)
      : [...acc.portfolio_ids, pid];
    setError(null);
    try {
      await updateBrokerPortfoliosAPI(acc.id, newIds);
    } catch (e) {
      setError(extractApiErrorMessage(e, t('error.saveFailed')));
    } finally {
      setSaving(null);
    }
  };

  if (isLoading) return <span className="adm-subtle">{t('common.loading')}</span>;
  if (allAccounts.length === 0) {
    return (
      <div className="adm-empty-accounts">
        <span className="adm-subtle">{t('common.none')}</span>
        <Button variant="link" isInline icon={<CogIcon />}
          onClick={() => navigate(`/config?from=${portfolioId}`)}>
          {t('nav.globalConfig')}
        </Button>
      </div>
    );
  }

  return (
    <>
    {error && <Alert variant="danger" isInline title={error} className="adm-alert-below" />}
    <div className="adm-accounts">
      {allAccounts.map(acc => (
        <label key={acc.id} className={[
          'adm-account',
          isAssigned(acc) && 'adm-account-assigned',
          saving === acc.id && 'adm-account-saving',
        ].filter(Boolean).join(' ')}>
          <input
            type="checkbox"
            checked={isAssigned(acc)}
            disabled={saving === acc.id}
            onChange={() => toggle(acc)}
          />
          <span className="adm-dot adm-dot-account" style={{ backgroundColor: acc.color ?? DEFAULT_SERIES_COLOR }} />
          {acc.name}
          <span className="adm-mono-hint">
            {acc.currency}
          </span>
        </label>
      ))}
    </div>
    </>
  );
}
