// SPDX-License-Identifier: AGPL-3.0-or-later
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Card, CardBody, CardTitle,
  PageSection, PageSectionVariants,
  Title,
  ToggleGroup, ToggleGroupItem,
} from '@patternfly/react-core';
import { useState, useRef, useEffect, useEffectEvent } from 'react';
import { formatEUR } from '../utils/format';
import { extractApiErrorMessage } from '../utils/errors';
import { useDashboard, useSystemSetting, simulateRebalancing } from '../api/queries';
import SyncBadge from '../components/SyncBadge';
import { renderLoadingState, renderErrorState } from '../components/QueryStateGuard';
import SimulatorControls from './rebalancing/SimulatorControls';
import { SufficiencyBanner, HybridBanner } from './rebalancing/SimulationBanners';
import PoolSimulationCard from './rebalancing/PoolSimulationCard';
import SeverityLegend from './rebalancing/SeverityLegend';
import {
  afterTotalFor, summarizeSimulation,
  type RebalMode,
} from './rebalancing/rebalancing.utils';
import type { RebalancingResult } from '../types';
import './portfolio.css';

const DEFAULT_TOLERANCE_OK_PCT = 1;
const DEFAULT_TOLERANCE_WARNING_PCT = 2;

export default function RebalancingPage() {
  const { t } = useTranslation();
  const { portfolioId } = useParams<{ portfolioId: string }>();

  const [rebalMode, setRebalMode] = useState<RebalMode>('contribution');
  const [injection, setInjection] = useState(0);
  const [commissionPct, setCommissionPct] = useState(0);
  const [commissionMin, setCommissionMin] = useState(0);
  const [rebalData, setRebalData] = useState<RebalancingResult | null>(null);
  const [rebalLoading, setRebalLoading] = useState(false);
  const [rebalError, setRebalError] = useState<string | null>(null);
  const rebalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Id of the latest simulation request: an older one answering late is ignored.
  const latestRequestRef = useRef(0);

  const {
    data: dashboard,
    isLoading: dashLoading,
    isError: dashError,
  } = useDashboard(portfolioId!);

  const { data: toleranceOkSetting } = useSystemSetting('rebalancing.tolerance_ok_pct');
  const { data: toleranceWarningSetting } = useSystemSetting('rebalancing.tolerance_warning_pct');
  const toleranceOkPct = parseFloat(toleranceOkSetting?.value ?? '') || DEFAULT_TOLERANCE_OK_PCT;
  const toleranceWarningPct = parseFloat(toleranceWarningSetting?.value ?? '') || DEFAULT_TOLERANCE_WARNING_PCT;

  const fetchRebalancing = async (inj: number, commPct: number, commMin: number) => {
    const requestId = ++latestRequestRef.current;
    const isLatest = () => requestId === latestRequestRef.current;
    setRebalLoading(true);
    try {
      const result = await simulateRebalancing({
        portfolio_id: Number(portfolioId),
        external_injection: inj,
        commission_pct: commPct,
        commission_min: commMin,
      });
      if (isLatest()) {
        setRebalData(result);
        setRebalError(null);
      }
    } catch (e) {
      if (isLatest()) setRebalError(extractApiErrorMessage(e, t('rebalancing.simulationError')));
    } finally {
      if (isLatest()) setRebalLoading(false);
    }
  };

  const handleInjectionChange = (val: number) => {
    setInjection(val);
    if (rebalTimerRef.current) clearTimeout(rebalTimerRef.current);
    rebalTimerRef.current = setTimeout(() => fetchRebalancing(val, commissionPct, commissionMin), 600);
  };

  // Automatically trigger the "Cash only" simulation as soon as the dashboard is loaded, and
  // again whenever its total changes. Only the dashboard total triggers it: the current
  // injection/commission inputs are read at that moment (an effect event), not watched.
  const simulateWithCurrentInputs = useEffectEvent(() => {
    if (dashboard) {
      fetchRebalancing(injection, commissionPct, commissionMin);
    }
  });
  const dashboardTotal = dashboard?.total_eur;
  useEffect(() => {
    simulateWithCurrentInputs();
  }, [dashboardTotal]);

  const handleCommissionChange = (commPct: number, commMin: number) => {
    setCommissionPct(commPct);
    setCommissionMin(commMin);
    if (rebalData !== null) {
      if (rebalTimerRef.current) clearTimeout(rebalTimerRef.current);
      rebalTimerRef.current = setTimeout(() => fetchRebalancing(injection, commPct, commMin), 600);
    }
  };

  useEffect(() => {
    return () => {
      if (rebalTimerRef.current) clearTimeout(rebalTimerRef.current);
    };
  }, []);

  if (dashLoading) return renderLoadingState(t('rebalancing.loadingSimulator'));
  if (dashError || !dashboard) return renderErrorState(t('error.loadingRebalancing'));

  const renderSimulation = (sim: RebalancingResult) => {
    const summary = summarizeSimulation(sim);
    const showFees = commissionPct > 0 || commissionMin > 0;
    // Always name the total capital being distributed on its own line — liquidity already
    // sitting on the account plus whatever was typed into "Capital à injecter".
    const liquidityNote = t('rebalancing.liquidityIncluded', { liquidity: formatEUR(summary.budget) });
    const afterTotal = afterTotalFor(rebalMode, summary.totalCurrent, sim.total_after);

    return (
      <>
        {/* Sufficiency banner */}
        {rebalMode === 'contribution' && summary.budget > 0 && (
          <SufficiencyBanner summary={summary} liquidityNote={liquidityNote} />
        )}

        {/* Banner Hybrid */}
        {rebalMode === 'hybrid' && (
          <HybridBanner summary={summary} totalAfter={sim.total_after} okPct={toleranceOkPct} liquidityNote={liquidityNote} />
        )}

        {/* Pool simulation grid, under the legend of its bars */}
        <SeverityLegend okPct={toleranceOkPct} warningPct={toleranceWarningPct} />
        <div className="pt-rb-grid">
          {summary.pools.map((p) => (
            <PoolSimulationCard key={p.id} pool={p} mode={rebalMode} afterTotal={afterTotal}
              showFees={showFees} toleranceOkPct={toleranceOkPct} toleranceWarningPct={toleranceWarningPct} />
          ))}
        </div>
      </>
    );
  };

  return (
    <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
      <div className="pt-header">
        <Title headingLevel="h1" size="xl">{t('rebalancing.title')}</Title>
        <SyncBadge />
      </div>

      <Card className="pt-rb-card">
        <CardTitle>
          <div className="pt-rb-title-row">
            <span>{t('rebalancing.simulator')}</span>
            <ToggleGroup aria-label={t('rebalancing.modeAria')}>
              <ToggleGroupItem text={t('rebalancing.modes.contribution')} isSelected={rebalMode === 'contribution'}
                onChange={() => setRebalMode('contribution')} />
              <ToggleGroupItem text={t('rebalancing.modes.hybrid')} isSelected={rebalMode === 'hybrid'}
                onChange={() => setRebalMode('hybrid')} />
              <ToggleGroupItem text={t('rebalancing.modes.hard')} isSelected={rebalMode === 'hard'}
                onChange={() => setRebalMode('hard')} />
            </ToggleGroup>
          </div>
        </CardTitle>
        <CardBody>
          <SimulatorControls
            mode={rebalMode}
            injection={injection}
            liquidityEur={dashboard?.liquidity_eur ?? 0}
            loading={rebalLoading}
            commissionPct={commissionPct}
            commissionMin={commissionMin}
            onInjectionChange={handleInjectionChange}
            onCommissionChange={handleCommissionChange}
          />

          {rebalError && (
            <Alert variant="danger" isInline title={rebalError} className="pt-rb-error" />
          )}

          {rebalData && renderSimulation(rebalData)}

          {!rebalData && (
            <div className="pt-empty">
              {t('rebalancing.noDataHint')}
            </div>
          )}
        </CardBody>
      </Card>
    </PageSection>
  );
}
