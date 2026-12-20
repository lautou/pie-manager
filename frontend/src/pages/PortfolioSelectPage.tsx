// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import {
	Button,
	Card,
	CardBody,
	CardTitle,
	EmptyState,
	EmptyStateBody,
	PageSection,
	PageSectionVariants,
	Spinner,
	Content,
	TextInput,
	ContentVariants,
	Title
} from '@patternfly/react-core';
import { ImportIcon, MagicIcon, PencilAltIcon, PlusCircleIcon, TrashIcon } from '@patternfly/react-icons';
import {
  usePortfolios, useCreatePortfolio, useRenamePortfolio, useDeletePortfolio, useCreateDemoPortfolio,
} from '../api/queries';
import { extractApiErrorMessage } from '../utils/errors';
import ConfirmModal from '../components/ConfirmModal';
import UpdateBadge from '../components/UpdateBadge';
import { GLOBAL_PAGES } from '../app/globalPages';
import { formatLocaleDate } from '../utils/format';
import './portfolio.css';

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return formatLocaleDate(d, { day: '2-digit', month: 'long', year: 'numeric' });
}

export default function PortfolioSelectPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: portfolios, isLoading, isError } = usePortfolios();
  const createPortfolio = useCreatePortfolio();
  const renamePortfolio = useRenamePortfolio();
  const deletePortfolio = useDeletePortfolio();
  const createDemoPortfolio = useCreateDemoPortfolio();

  const [createOpen, setCreateOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [renameTarget, setRenameTarget] = useState<{ id: number; name: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; name: string } | null>(null);
  const [error, setError] = useState('');

  // Runs a modal's action; a failure keeps the modal open with the API's message.
  const runOrShowError = async (action: () => Promise<void>, fallbackKey = 'error.saveFailed') => {
    setError('');
    try {
      await action();
    } catch (e) {
      setError(extractApiErrorMessage(e, t(fallbackKey)));
    }
  };

  const handleCreate = async () => {
    if (!newName.trim()) return;
    await runOrShowError(async () => {
      await createPortfolio.mutateAsync({ name: newName.trim() });
      setCreateOpen(false);
      setNewName('');
    });
  };

  const handleRename = async () => {
    const name = renameTarget?.name.trim();
    if (!renameTarget || !name) return;
    await runOrShowError(async () => {
      await renamePortfolio.mutateAsync({ id: renameTarget.id, name });
      setRenameTarget(null);
    });
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleteConfirmName !== deleteTarget.name) return;
    await runOrShowError(async () => {
      await deletePortfolio.mutateAsync(deleteTarget.id);
      setDeleteTarget(null);
      setDeleteConfirmName('');
    }, 'error.deleteFailed');
  };

  const handleGenerateDemo = () => runOrShowError(async () => {
    const demo = await createDemoPortfolio.mutateAsync();
    setDemoOpen(false);
    navigate(`/portfolio/${demo.id}/dashboard`);
  });

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <Content className="pt-select-intro">
        <Title headingLevel="h1" size="2xl">{t('app.name')}</Title>
        <Content component={ContentVariants.p}>{t('portfolioSelect.title')}</Content>
      </Content>

      {isLoading && (
        <div className="pt-select-spinner">
          <Spinner size="xl" />
        </div>
      )}

      {isError && (
        <Content className="pt-select-error">
          <Content component="p">{t('portfolioSelect.loadError')}</Content>
        </Content>
      )}

      {/* Empty state */}
      {!isLoading && !isError && portfolios?.length === 0 && (
        <EmptyState titleText={<Title headingLevel="h2" size="lg">{t('portfolioSelect.noPortfolios')}</Title>}>
          <EmptyStateBody>
            <Trans i18nKey="portfolioSelect.emptyHint" components={{ br: <br /> }} />
          </EmptyStateBody>
          <Button variant="primary" icon={<PlusCircleIcon />} onClick={() => setCreateOpen(true)}>
            {t('portfolioSelect.createPortfolio')}
          </Button>
          <div className="pt-mt-1">
            <Button variant="secondary" icon={<MagicIcon />} onClick={() => { setDemoOpen(true); setError(''); }}>
              {t('portfolioSelect.generateDemo')}
            </Button>
          </div>
        </EmptyState>
      )}

      {/* Portfolio list */}
      {portfolios && portfolios.length > 0 && (
        <>
          <div className="pt-select-list">
            {portfolios.map((portfolio) => (
              <div key={portfolio.id} className="pt-select-item">
                <Card className="pt-select-card">
                  <CardTitle>
                    <span
                      className="pt-select-name"
                      onClick={() => navigate(`/portfolio/${portfolio.id}/dashboard`)}
                    >
                      {portfolio.name}
                    </span>
                  </CardTitle>
                  <CardBody>
                    {fmtDate(portfolio.created_at) && (
                      <div className="pt-select-created">
                        {t('portfolioSelect.createdOn', { date: fmtDate(portfolio.created_at) })}
                      </div>
                    )}
                    <div className="pt-select-actions">
                      <Button variant="primary" size="sm"
                        onClick={() => navigate(`/portfolio/${portfolio.id}/dashboard`)}>
                        {t('portfolioSelect.open')}
                      </Button>
                      <Button variant="secondary" size="sm" icon={<ImportIcon />}
                        onClick={() => navigate(`/portfolio/${portfolio.id}/import`)}>
                        {t('common.import')}
                      </Button>
                      <Button variant="secondary" size="sm" icon={<PencilAltIcon />}
                        onClick={() => { setRenameTarget({ id: portfolio.id, name: portfolio.name }); setError(''); }}>
                        {t('portfolioSelect.rename')}
                      </Button>
                      <Button variant="danger" size="sm" icon={<TrashIcon />}
                        onClick={() => { setDeleteTarget({ id: portfolio.id, name: portfolio.name }); setError(''); }}>
                        {t('common.delete')}
                      </Button>
                    </div>
                  </CardBody>
                </Card>
              </div>
            ))}
          </div>

          <div className="pt-select-footer">
            <Button variant="secondary" icon={<PlusCircleIcon />} onClick={() => { setCreateOpen(true); setError(''); setNewName(''); }}>
              {t('portfolioSelect.newPortfolio')}
            </Button>
            <Button variant="secondary" icon={<MagicIcon />} onClick={() => { setDemoOpen(true); setError(''); }}>
              {t('portfolioSelect.generateDemo')}
            </Button>
          </div>
        </>
      )}

      {/* The app-wide pages, which need no portfolio (their back button returns here) */}
      {!isLoading && (
        <nav className="pt-select-global" aria-label={t('portfolioSelect.globalPages')}>
          {GLOBAL_PAGES.map(({ path, labelKey, icon: Icon, updateBadge }) => (
            <Button key={path} variant="tertiary" icon={<Icon />} onClick={() => navigate(path)}>
              {t(labelKey)}
              {updateBadge && <UpdateBadge />}
            </Button>
          ))}
        </nav>
      )}

      {/* Create modal */}
      <ConfirmModal
        isOpen={createOpen}
        title={t('portfolioSelect.newPortfolio')}
        variant="primary"
        confirmLabel={t('common.create')}
        isLoading={createPortfolio.isPending}
        error={error}
        onConfirm={handleCreate}
        onCancel={() => { setCreateOpen(false); setError(''); }}
      >
        <TextInput placeholder={t('portfolioSelect.namePlaceholder')} value={newName}
          onChange={(_e, v) => setNewName(v)}
          onKeyDown={(e) => e.key === 'Enter' && handleCreate()} />
      </ConfirmModal>

      {/* Rename modal */}
      <ConfirmModal
        isOpen={!!renameTarget}
        title={t('portfolioSelect.editPortfolio')}
        variant="primary"
        confirmLabel={t('portfolioSelect.rename')}
        isLoading={renamePortfolio.isPending}
        error={error}
        onConfirm={handleRename}
        onCancel={() => { setRenameTarget(null); setError(''); }}
      >
        <TextInput value={renameTarget?.name ?? ''}
          onChange={(_e, v) => setRenameTarget(
            target => target ? { ...target, name: v } : target,
          )}
          onKeyDown={(e) => e.key === 'Enter' && handleRename()} />
      </ConfirmModal>

      {/* Delete confirmation modal — GitHub-style name confirmation */}
      <ConfirmModal
        isOpen={!!deleteTarget}
        title={t('portfolioSelect.deleteTitle')}
        variant="danger"
        confirmLabel={t('portfolioSelect.deleteConfirmButton')}
        isLoading={deletePortfolio.isPending}
        isConfirmDisabled={deleteConfirmName !== deleteTarget?.name}
        error={error}
        onConfirm={handleDelete}
        onCancel={() => { setDeleteTarget(null); setDeleteConfirmName(''); setError(''); }}
      >
        <Content component={ContentVariants.p}>
          <Trans i18nKey="portfolioSelect.deleteWarning" values={{ name: deleteTarget?.name }} components={{ strong: <strong /> }} />
        </Content>
        <div className="pt-delete-confirm">
          <div className="pt-delete-label">
            <Trans i18nKey="portfolioSelect.deleteTypeName" values={{ name: deleteTarget?.name }} components={{ strong: <strong /> }} />
          </div>
          <TextInput
            value={deleteConfirmName}
            onChange={(_e, v) => setDeleteConfirmName(v)}
            onPaste={(e) => e.preventDefault()}
            placeholder={deleteTarget?.name}
            validated={deleteConfirmName === deleteTarget?.name ? 'success' : deleteConfirmName ? 'error' : 'default'}
            aria-label={t('portfolioSelect.confirmNameAria')}
            autoComplete="off"
          />
          <div className="pt-delete-hint">
            {t('portfolioSelect.pasteDisabled')}
          </div>
        </div>
      </ConfirmModal>

      {/* Generate demo portfolio confirmation modal */}
      <ConfirmModal
        isOpen={demoOpen}
        title={t('portfolioSelect.generateDemoTitle')}
        variant="primary"
        confirmLabel={t('portfolioSelect.generateDemoConfirm')}
        isLoading={createDemoPortfolio.isPending}
        error={error}
        onConfirm={handleGenerateDemo}
        onCancel={() => { setDemoOpen(false); setError(''); }}
      >
        <Content component={ContentVariants.p}>{t('portfolioSelect.generateDemoBody')}</Content>
      </ConfirmModal>
    </PageSection>
  );
}
