// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Button } from '@patternfly/react-core';
import { useState } from 'react';
import type { FiscalPvDetail } from '../../api/queries';
import DisposalTable from './DisposalTable';

/** "View detail" toggle revealing the current year's disposals, gains and losses apart. */
export default function RealizedDisposalsDetail({
  gains,
  losses,
}: {
  gains: FiscalPvDetail[];
  losses: FiscalPvDetail[];
}) {
  const { t } = useTranslation();
  const [showDetail, setShowDetail] = useState(false);

  return (
    <div style={{ marginTop: '1rem' }}>
      <Button
        variant="link"
        isInline
        onClick={() => setShowDetail((s) => !s)}
        style={{ fontSize: '0.82rem' }}
      >
        {showDetail ? t('taxation.hideDetail') : t('taxation.viewDetail')}
      </Button>
      {showDetail && (
        <>
          {gains.length > 0 && (
            <div style={{ marginTop: '0.5rem' }}>
              <strong style={{ fontSize: '0.85rem', color: '#137333' }}>
                {t('taxation.realizedGains')}
              </strong>
              <DisposalTable rows={gains} />
            </div>
          )}
          {losses.length > 0 && (
            <div style={{ marginTop: '0.5rem' }}>
              <strong style={{ fontSize: '0.85rem', color: '#c00' }}>
                {t('taxation.realizedLosses')}
              </strong>
              <DisposalTable rows={losses} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
