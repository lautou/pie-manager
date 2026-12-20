// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from 'react-i18next';
import {
  Card, CardBody, CardTitle, Label, Spinner,
} from '@patternfly/react-core';
import { Table, Thead, Tbody, Tr, Th, Td } from '@patternfly/react-table';
import { useQuadrant, useHoldings } from '../api/queries';
import { computeAllocationByCategory } from '../utils/portfolioAllocation';
import { formatNumber, formatPct1 } from '../utils/format';
import { QUADRANT_FAVORABILITY, QUADRANT_ORDER, CATEGORY_ORDER } from '../utils/quadrantContent';
import type { MacroQuadrant } from '../types';
import type { AllocationCategory } from '../utils/portfolioAllocation';
import './indicators.css';

/**
 * Growth/inflation quadrant classifier — see docs/ROADMAP.md's "Quadrant macro-économique"
 * entry for the full design brief. Purely informational: never writes to Pool.target_pct,
 * never suggests a rebalancing action.
 *
 * `portfolioId` is an explicit, caller-supplied prop, never inferred from the URL — the
 * global `/indicators` page (GrowthInflationSection.tsx) omits it entirely (pure macro
 * read, no per-portfolio comparison), while RebalancingPage.tsx passes its own route
 * portfolio ID (a page already scoped to one portfolio, name shown in its header). See
 * .claude/rules/macro-indicators.md's "Quadrant" section for why the previous
 * URL-`?from=`-param approach (silently comparing against whichever portfolio the user
 * last viewed, with nothing on screen naming it) was replaced.
 */
export default function QuadrantCard({ region, regionLabel, portfolioId }: {
  region: string; regionLabel: string; portfolioId?: number | string;
}) {
  const { t } = useTranslation();

  const { data: quadrant, isLoading } = useQuadrant(region);
  const { data: holdings } = useHoldings(portfolioId);

  const allocation = holdings ? computeAllocationByCategory(holdings) : null;

  if (isLoading) {
    return (
      <Card className="ind-card">
        <CardBody><Spinner size="md" /></CardBody>
      </Card>
    );
  }

  const activeQuadrant = quadrant?.quadrant ?? null;

  return (
    <Card className="ind-card">
      <CardTitle>{t('indicators.quadrantTitle', { region: regionLabel })}</CardTitle>
      <CardBody>
        {activeQuadrant === null ? (
          <p>{t('indicators.quadrantNoData')}</p>
        ) : (
          <>
            <div className="ind-quadrant-row">
              <Label color="blue" className="ind-quadrant-label">
                {t(`indicators.quadrant.${activeQuadrant}`)}
              </Label>
              {quadrant?.overall_confidence != null && (
                <span className="ind-hint">
                  {t('indicators.quadrantConfidence', { value: formatNumber(quadrant.overall_confidence, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })}
                </span>
              )}
            </div>

            <Table aria-label={t('indicators.quadrantFavorabilityTableLabel')} variant="compact">
              <Thead>
                <Tr>
                  <Th>{t('indicators.quadrantAssetColumn')}</Th>
                  <Th>{t('indicators.quadrantFavorabilityColumn')}</Th>
                  {portfolioId && <Th>{t('indicators.quadrantAllocationColumn')}</Th>}
                </Tr>
              </Thead>
              <Tbody>
                {CATEGORY_ORDER.map((category: AllocationCategory) => {
                  const favorability = QUADRANT_FAVORABILITY[activeQuadrant as MacroQuadrant][category];
                  return (
                    <Tr key={category}>
                      <Td>{t(`indicators.quadrantCategory.${category}`)}</Td>
                      <Td>
                        <Label color={favorability === 'favorable' ? 'green' : 'red'}>
                          {t(`indicators.quadrantFavorability.${favorability}`)}
                        </Label>
                      </Td>
                      {portfolioId && (
                        <Td>{allocation ? formatPct1(allocation[category]) : '—'}</Td>
                      )}
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>
          </>
        )}
      </CardBody>
    </Card>
  );
}

// Exported for tests that want to assert on the full quadrant list without importing internals.
export { QUADRANT_ORDER };
