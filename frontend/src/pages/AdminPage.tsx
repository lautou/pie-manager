// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card, CardBody, CardTitle,
  PageSection, PageSectionVariants,
  Content, ContentVariants, Title,
} from '@patternfly/react-core';
import { CogIcon, PlusCircleIcon } from '@patternfly/react-icons';
import {
  usePools, usePoolProducts, useProducts, useAllBrokers,
  useCreatePool, useUpdatePool, useDeletePool, useAddTickerToPool, useRemoveTickerFromPool,
  useUpdateBrokerPortfolios,
} from '../api/queries';
import type { Pool, Broker } from '../types';
import { useColumnSort, byValue } from '../hooks/useColumnSort';
import ConfirmModal from '../components/ConfirmModal';
import { extractApiErrorMessage } from '../utils/errors';
import { DEFAULT_ENTITY_COLOR, DEFAULT_SERIES_COLOR } from '../theme/chartPalette';
import { ui } from '../theme/uiColors';
import './admin.css';

// ── Pool Management sub-component ─────────────────────────────────────────

/** Sortable columns of the pools table. */
type PoolSortCol = 'name' | 'strategy' | 'target_pct' | 'is_active';

function PoolManager({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  // Each change refreshes every screen showing pool figures (dashboard, holdings, allocation).
  const createPool = useCreatePool();
  const updatePool = useUpdatePool();
  const deletePool = useDeletePool();
  const addTickerToPool = useAddTickerToPool();
  const removeTickerFromPool = useRemoveTickerFromPool();
  const { data: pools = [], refetch: refetchPools } = usePools(portfolioId);
  const { data: products = [] } = useProducts();
  const [selectedPool, setSelectedPool] = useState<Pool | null>(null);
  const { data: poolProducts = [], refetch: refetchProducts } = usePoolProducts(selectedPool?.id ?? null);

  // Sortable pools table
  const { sorted: sortedPools, toggle: togglePool, indicator: poolInd, thStyle: poolTh } =
    useColumnSort<Pool, PoolSortCol>(
      pools,
      byValue((p, col) => col === 'target_pct' ? p.target_pct : col === 'is_active' ? (p.is_active ? 1 : 0) : p[col]),
      'name',
    );

  // Pool form state
  const [editingPool, setEditingPool] = useState<Pool | null>(null);
  const [newName, setNewName] = useState('');
  const [newStrategy, setNewStrategy] = useState<'Offensive' | 'Defensive'>('Offensive');
  const [newTarget, setNewTarget] = useState('25');
  const [newColor, setNewColor] = useState(DEFAULT_ENTITY_COLOR);
  const [poolError, setPoolError] = useState('');

  // Ticker search
  const [tickerSearch, setTickerSearch] = useState('');
  const [poolDeleteTarget, setPoolDeleteTarget] = useState<Pool | null>(null);
  const [isDeletingPool, setIsDeletingPool] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const openNew = () => {
    setEditingPool({ id: 0, portfolio_id: Number(portfolioId), name: '', strategy: 'Offensive', target_pct: 0.25, is_active: true, color: null });
    setNewName(''); setNewStrategy('Offensive'); setNewTarget('25'); setNewColor(DEFAULT_ENTITY_COLOR); setPoolError('');
  };
  const openEdit = (p: Pool) => {
    setEditingPool(p);
    setNewName(p.name); setNewStrategy(p.strategy as 'Offensive' | 'Defensive');
    setNewTarget(String(Math.round(p.target_pct * 100))); setNewColor(p.color ?? DEFAULT_ENTITY_COLOR); setPoolError('');
  };
  const cancelEdit = () => { setEditingPool(null); setPoolError(''); };

  const savePool = async () => {
    if (!newName.trim()) { setPoolError(t('pools.nameRequired')); return; }
    const pct = parseFloat(newTarget) / 100;
    if (isNaN(pct) || pct < 0 || pct > 1) { setPoolError(t('pools.invalidTarget')); return; }
    try {
      if (editingPool!.id === 0) {
        await createPool({ portfolio_id: Number(portfolioId), name: newName.trim(), strategy: newStrategy, target_pct: pct, is_active: true, color: newColor });
      } else {
        await updatePool(editingPool!.id, { name: newName.trim(), strategy: newStrategy, target_pct: pct, color: newColor });
      }
      setEditingPool(null); setPoolError('');
      refetchPools();
    } catch (e) { setPoolError(extractApiErrorMessage(e, t('error.saveFailed'))); }
  };

  const handleDelete = (p: Pool) => {
    setPoolDeleteTarget(p);
  };

  const handleConfirmDeletePool = async () => {
    // The confirm modal is only open (and its button only clickable) while poolDeleteTarget is set.
    const target = poolDeleteTarget!;
    setIsDeletingPool(true);
    try {
      await deletePool(target.id);
      if (selectedPool?.id === target.id) setSelectedPool(null);
      refetchPools();
      setPoolDeleteTarget(null);
      setActionError(null);
    } catch (e) { setActionError(extractApiErrorMessage(e, t('error.deleteFailed'))); }
    finally { setIsDeletingPool(false); }
  };

  // The add/remove ticker controls only render inside the panel shown while selectedPool is set.
  const handleAddTicker = async (ticker: string) => {
    try {
      await addTickerToPool(selectedPool!.id, ticker);
      refetchProducts();
      setTickerSearch(''); setActionError(null);
    }
    catch (e) { setActionError(extractApiErrorMessage(e, t('error.saveFailed'))); }
  };

  const handleRemoveTicker = async (ticker: string) => {
    try {
      await removeTickerFromPool(selectedPool!.id, ticker);
      refetchProducts();
      setActionError(null);
    }
    catch (e) { setActionError(extractApiErrorMessage(e, t('error.saveFailed'))); }
  };

  const assignedTickers = new Set(poolProducts.map(pp => pp.ticker));
  const availableProducts = products.filter(p =>
    !assignedTickers.has(p.ticker) &&
    (tickerSearch === '' || p.ticker.toLowerCase().includes(tickerSearch.toLowerCase()) || p.name.toLowerCase().includes(tickerSearch.toLowerCase()))
  ).slice(0, 10);

  return (
    <div>
      {actionError && (
        <Alert variant="danger" isInline title={actionError} className="adm-alert-below" />
      )}

      {/* Pool list */}
      <div className="adm-toolbar">
        <span className="adm-count">{pools.length} pool(s)</span>
        <Button variant="primary" icon={<PlusCircleIcon />} size="sm" onClick={openNew}>{t('pools.newPool')}</Button>
      </div>

      <table className="adm-table">
        <thead>
          <tr className="adm-thead-row">
            <th style={poolTh('name')} onClick={() => togglePool('name')}>{t('pools.fields.name')}{poolInd('name')}</th>
            <th style={poolTh('strategy')} onClick={() => togglePool('strategy')}>{t('pools.fields.strategy')}{poolInd('strategy')}</th>
            <th style={poolTh('target_pct')} onClick={() => togglePool('target_pct')}>{t('pools.fields.target')}{poolInd('target_pct')}</th>
            <th style={poolTh('is_active')} onClick={() => togglePool('is_active')}>{t('pools.fields.active')}{poolInd('is_active')}</th>
            <th className="adm-th-plain"></th>
          </tr>
        </thead>
        <tbody>
          {sortedPools.map((p) => (
            <tr key={p.id} onClick={() => setSelectedPool(selectedPool?.id === p.id ? null : p)}
              className={selectedPool?.id === p.id ? 'adm-pool-row adm-pool-row-selected' : 'adm-pool-row'}>
              <td className="adm-td adm-td-name">
                <span className="adm-dot adm-dot-pool" style={{ backgroundColor: p.color ?? DEFAULT_SERIES_COLOR }} />
                {p.name}
              </td>
              <td className="adm-td">
                <span className={p.strategy === 'Offensive' ? 'adm-strategy adm-strategy-offensive' : 'adm-strategy adm-strategy-defensive'}>{p.strategy}</span>
              </td>
              <td className="adm-td">{Math.round(p.target_pct * 100)}%</td>
              <td className="adm-td">{p.is_active ? '✅' : '⏸️'}</td>
              <td className="adm-td adm-td-actions" onClick={e => e.stopPropagation()}>
                <button className="adm-btn-sm adm-btn-edit" onClick={() => openEdit(p)}>✏️</button>
                <button className="adm-btn-sm adm-btn-delete" onClick={() => handleDelete(p)}>🗑</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Inline pool form */}
      {editingPool && (
        <div className="adm-pool-form">
          <strong className="adm-strong">{editingPool.id === 0 ? t('pools.newPool') : `${t('pools.editPool')} — ${editingPool.name}`}</strong>
          <div className="adm-pool-form-fields">
            <div><label className="adm-label">{t('pools.fields.name')}</label>
              <input value={newName} onChange={e => setNewName(e.target.value)} className="adm-input adm-input-w160" /></div>
            <div><label className="adm-label">{t('pools.fields.strategy')}</label>
              <select value={newStrategy} onChange={e => setNewStrategy(e.target.value as 'Offensive' | 'Defensive')} className="adm-input">
                <option value="Offensive">{t('pools.strategies.offensive')}</option>
                <option value="Defensive">{t('pools.strategies.defensive')}</option>
              </select></div>
            <div><label className="adm-label">{t('pools.fields.target')}</label>
              <input type="number" value={newTarget} onChange={e => setNewTarget(e.target.value)} className="adm-input adm-input-w70" min={1} max={100} /></div>
            <div><label className="adm-label">{t('pools.fields.color')}</label>
              <div className="adm-color-row">
                <input type="color" value={newColor} onChange={e => setNewColor(e.target.value)}
                  className="adm-color-input" />
                <span className="adm-mono-hint">{newColor}</span>
              </div>
            </div>
            <div className="adm-form-actions">
              <Button variant="primary" size="sm" onClick={savePool}>{t('common.save')}</Button>
              <Button variant="secondary" size="sm" onClick={cancelEdit}>{t('common.cancel')}</Button>
            </div>
          </div>
          {poolError && <div className="adm-error">{poolError}</div>}
        </div>
      )}

      {/* Pool tickers panel */}
      {selectedPool && (
        <div className="adm-tickers-panel">
          <div className="adm-toolbar">
            <strong className="adm-strong">{t('admin.poolAssetsTitle', { name: selectedPool.name })}</strong>
            <button onClick={() => setSelectedPool(null)} className="adm-close-btn">✕</button>
          </div>

          {/* Current tickers */}
          {poolProducts.length === 0
            ? <p className="adm-empty">{t('dashboard.noPositionInPool')}</p>
            : <div className="adm-chips">
                {poolProducts.map(pp => (
                  <span key={pp.ticker} className="adm-chip">
                    {pp.ticker}
                    <button onClick={() => handleRemoveTicker(pp.ticker)}
                      className="adm-chip-remove">×</button>
                  </span>
                ))}
              </div>
          }

          {/* Add ticker search */}
          <div className="adm-search-row">
            <input placeholder={t('pools.searchTicker')} value={tickerSearch} onChange={e => setTickerSearch(e.target.value)}
              className="adm-input adm-input-grow" />
          </div>
          {tickerSearch && availableProducts.length > 0 && (
            <div className="adm-results">
              {availableProducts.map(p => (
                <div key={p.ticker} onClick={() => handleAddTicker(p.ticker)}
                  className="adm-result"
                  onMouseEnter={e => (e.currentTarget.style.background = ui.background.secondary)}
                  onMouseLeave={e => (e.currentTarget.style.background = '')}>
                  <span><strong>{p.ticker}</strong> — {p.name}</span>
                  <span className="adm-add-hint">+ {t('pools.addTicker')}</span>
                </div>
              ))}
            </div>
          )}
          {tickerSearch && availableProducts.length === 0 && (
            <p className="adm-empty-search">{t('admin.noAvailableAssets', { search: tickerSearch })}</p>
          )}
        </div>
      )}

      <ConfirmModal
        isOpen={!!poolDeleteTarget}
        title={t('common.confirmDeleteTitle')}
        message={poolDeleteTarget ? t('pools.deleteConfirm', { name: poolDeleteTarget.name }) : ''}
        isLoading={isDeletingPool}
        onConfirm={handleConfirmDeletePool}
        onCancel={() => setPoolDeleteTarget(null)}
      />
    </div>
  );
}

// ── Commission Manager sub-component ─────────────────────────────────────


// ── Account assignment for this portfolio ──────────────────────────────────

function AccountAssignmentManager({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Refreshes the broker list, cached under ['brokers', pid] and ['brokers', 'all'].
  const updateBrokerPortfoliosAPI = useUpdateBrokerPortfolios();
  const { data: allAccounts = [], isLoading } = useAllBrokers();
  const pid = Number(portfolioId);
  const [saving, setSaving] = useState<number | null>(null);

  const isAssigned = (acc: Broker) => acc.portfolio_ids.includes(pid);

  const toggle = async (acc: Broker) => {
    setSaving(acc.id);
    const newIds = isAssigned(acc)
      ? acc.portfolio_ids.filter(x => x !== pid)
      : [...acc.portfolio_ids, pid];
    try {
      await updateBrokerPortfoliosAPI(acc.id, newIds);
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
  );
}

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
