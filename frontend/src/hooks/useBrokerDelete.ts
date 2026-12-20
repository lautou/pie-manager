// SPDX-License-Identifier: AGPL-3.0-or-later
// Deleting a broker from CommissionManager (pages/globalConfig/CommissionManager.tsx), behind a
// confirmation. Creating and editing one goes through the broker popup: useBrokerEditor.ts.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeleteBroker } from '../api/queries';
import type { Broker } from '../types';
import { extractApiErrorMessage } from '../utils/errors';

export function useBrokerDelete() {
  const { t } = useTranslation();
  // Deleting a broker also refreshes its wallets and the Tax page.
  const deleteBroker = useDeleteBroker();
  const [target, setTarget] = useState<Broker | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    // The confirm modal is only open (and its button only clickable) while a target is set.
    const broker = target!;
    setDeleting(true);
    try {
      await deleteBroker(broker.id);
      setTarget(null);
      setError(null);
    } catch (e) { setError(extractApiErrorMessage(e, t('brokers.deleteError'))); }
    finally { setDeleting(false); }
  };

  return { target, deleting, error, ask: setTarget, cancel: () => setTarget(null), confirm };
}
