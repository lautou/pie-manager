// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCreatePool, useUpdatePool } from '../../api/queries';
import type { Pool } from '../../types';
import { extractApiErrorMessage } from '../../utils/errors';
import { DEFAULT_ENTITY_COLOR } from '../../theme/chartPalette';
import { parseTargetPct } from './admin.utils';

export type PoolStrategy = 'Offensive' | 'Defensive';

/**
 * State and actions of the pool popup's form: open it blank (new pool, id 0) or filled from a
 * pool, validate, create or update, then refetch the pools list. Creating a pool keeps the popup
 * open on the saved pool, so its products can be assigned right away; updating one closes it.
 */
export function usePoolForm(portfolioId: string, refetchPools: () => unknown) {
  const { t } = useTranslation();
  // Each change refreshes every screen showing pool figures (dashboard, holdings, allocation).
  const createPool = useCreatePool();
  const updatePool = useUpdatePool();

  const [editingPool, setEditingPool] = useState<Pool | null>(null);
  const [name, setName] = useState('');
  const [strategy, setStrategy] = useState<PoolStrategy>('Offensive');
  const [target, setTarget] = useState('25');
  const [color, setColor] = useState(DEFAULT_ENTITY_COLOR);
  const [error, setError] = useState('');

  const openNew = () => {
    setEditingPool({ id: 0, portfolio_id: Number(portfolioId), name: '', strategy: 'Offensive', target_pct: 0.25, is_active: true, color: null });
    setName(''); setStrategy('Offensive'); setTarget('25'); setColor(DEFAULT_ENTITY_COLOR); setError('');
  };
  const openEdit = (p: Pool) => {
    setEditingPool(p);
    setName(p.name); setStrategy(p.strategy as PoolStrategy);
    setTarget(String(Math.round(p.target_pct * 100))); setColor(p.color ?? DEFAULT_ENTITY_COLOR); setError('');
  };
  const cancel = () => { setEditingPool(null); setError(''); };

  const save = async () => {
    if (!name.trim()) { setError(t('pools.nameRequired')); return; }
    const pct = parseTargetPct(target);
    if (pct === null) { setError(t('pools.invalidTarget')); return; }
    try {
      if (editingPool!.id === 0) {
        openEdit(await createPool({ portfolio_id: Number(portfolioId), name: name.trim(), strategy, target_pct: pct, is_active: true, color }));
      } else {
        await updatePool(editingPool!.id, { name: name.trim(), strategy, target_pct: pct, color });
        cancel();
      }
      refetchPools();
    } catch (e) { setError(extractApiErrorMessage(e, t('error.saveFailed'))); }
  };

  return {
    editingPool, name, setName, strategy, setStrategy, target, setTarget, color, setColor, error,
    openNew, openEdit, cancel, save,
  };
}

export type PoolFormState = ReturnType<typeof usePoolForm>;
