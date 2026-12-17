// SPDX-License-Identifier: AGPL-3.0-or-later
// The index chart's series legend (strategy, pool and position views): one toggle per series
// and a "show all" button once some are hidden.
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_SERIES_COLOR, POOL_COLORS } from '../theme/chartPalette';
import { ui } from '../theme/uiColors';
import {
  DEF_COLOR, OFF_COLOR, STRATEGY_KEYS, isShown, shortTicker, toggleSolo, type IndexView,
} from './indexChart.utils';
import './charts.css';

type VisibilitySetter = Dispatch<SetStateAction<Set<string> | null>>;

/** One series toggle in the index chart's legend: a colour swatch and the series label. */
function LegendToggleButton({ label, color, hidden, onClick }: {
  label: string; color: string; hidden: boolean; onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button onClick={onClick} title={hidden ? t('performance.indexChart.show') : t('performance.indexChart.hide')} className={hidden ? 'chart-legend-btn chart-legend-btn--hidden' : 'chart-legend-btn'}>
      <span className="chart-legend-swatch" style={{ backgroundColor: hidden ? ui.border.default : color }} />
      {label}
    </button>
  );
}

/** A legend row: one toggle per series, then "show all" when `visible` hides one of them. */
function LegendGroup({ items, visible, setVisible }: {
  items: { key: string; label: string; color: string }[];
  visible: Set<string> | null;
  setVisible: VisibilitySetter;
}) {
  const { t } = useTranslation();
  return (
    <div className="chart-legend">
      {items.map(({ key, label, color }) => (
        <LegendToggleButton
          key={key}
          label={label}
          color={color}
          hidden={!isShown(visible, key)}
          onClick={() => setVisible((prev) => toggleSolo(prev, key))}
        />
      ))}
      {visible !== null && items.some(({ key }) => !isShown(visible, key)) && (
        <button onClick={() => setVisible(null)} className="chart-show-all-btn">↺ {t('performance.indexChart.showAll')}</button>
      )}
    </div>
  );
}

/** The legend of the current view; the total view has none. */
export default function IndexChartLegend({
  indexView, activePools, activeHoldingTickers, holdingColorMap,
  visiblePools, setVisiblePools, visibleStrats, setVisibleStrats, visibleHoldings, setVisibleHoldings,
}: {
  indexView: IndexView;
  activePools: string[];
  activeHoldingTickers: string[];
  holdingColorMap: Record<string, string>;
  visiblePools: Set<string> | null;
  setVisiblePools: VisibilitySetter;
  visibleStrats: Set<string> | null;
  setVisibleStrats: VisibilitySetter;
  visibleHoldings: Set<string> | null;
  setVisibleHoldings: VisibilitySetter;
}) {
  const { t } = useTranslation();
  if (indexView === 'strategie') {
    const colors: Record<string, string> = { Offensif: OFF_COLOR, Défensif: DEF_COLOR };
    const items = STRATEGY_KEYS.map((key) => ({ key, label: t(`performance.strategy.${key}`), color: colors[key] }));
    return <LegendGroup items={items} visible={visibleStrats} setVisible={setVisibleStrats} />;
  }
  if (indexView === 'pools') {
    const items = activePools.map((name) => ({ key: name, label: name, color: POOL_COLORS[name] ?? DEFAULT_SERIES_COLOR }));
    return <LegendGroup items={items} visible={visiblePools} setVisible={setVisiblePools} />;
  }
  if (indexView === 'positions') {
    const items = activeHoldingTickers.map((ticker) => ({ key: ticker, label: shortTicker(ticker), color: holdingColorMap[ticker] }));
    return <LegendGroup items={items} visible={visibleHoldings} setVisible={setVisibleHoldings} />;
  }
  return null;
}
