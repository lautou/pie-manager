// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import { Button } from '@patternfly/react-core';
import { useState } from 'react';
import type { FiscalPvDetail } from '../../api/queries';
import DisposalTable from './DisposalTable';
import './tax.css';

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
    <div className="tax-mt-1">
      <Button
        variant="link"
        isInline
        onClick={() => setShowDetail((s) => !s)}
        className="tax-detail-toggle"
      >
        {showDetail ? t('taxation.hideDetail') : t('taxation.viewDetail')}
      </Button>
      {showDetail && (
        <>
          {gains.length > 0 && (
            <div className="tax-mt-half">
              <strong className="tax-group-label tax-success">
                {t('taxation.realizedGains')}
              </strong>
              <DisposalTable rows={gains} />
            </div>
          )}
          {losses.length > 0 && (
            <div className="tax-mt-half">
              <strong className="tax-group-label tax-danger">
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
