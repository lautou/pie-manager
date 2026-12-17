// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { MouseEvent } from 'react';
import {
  brushTimeRange, nearestIndex, pointerTime, seriesTimeRange, useChartZoom, visibleTimeRange,
  type TimeRange, type ZoomBrush,
} from './useChartZoom';

const RANGE: TimeRange = [0, 1000];

describe('visibleTimeRange', () => {
  it('prefers the zoomed domain', () => {
    expect(visibleTimeRange([new Date(10), new Date(20)], RANGE)).toEqual([10, 20]);
  });
  it('falls back to the data range', () => {
    expect(visibleTimeRange(undefined, RANGE)).toBe(RANGE);
    expect(visibleTimeRange(undefined, null)).toBeNull();
  });
});

describe('seriesTimeRange', () => {
  const t = (n: number) => n;
  it('returns first and last timestamps', () => {
    expect(seriesTimeRange([5, 7, 9], t)).toEqual([5, 9]);
  });
  it('returns null under the minimum point count (2 by default)', () => {
    expect(seriesTimeRange([5], t)).toBeNull();
    expect(seriesTimeRange([5], t, 1)).toEqual([5, 5]);
  });
});

describe('pointerTime', () => {
  it('maps a pointer inside the plot to a timestamp', () => {
    // plot spans x = 50..150 (width 200, padding 50/50)
    expect(pointerTime(100, 200, 50, 50, RANGE)).toBe(500);
  });
  it('returns null outside the plot or on a collapsed plot', () => {
    expect(pointerTime(40, 200, 50, 50, RANGE)).toBeNull();
    expect(pointerTime(160, 200, 50, 50, RANGE)).toBeNull();
    expect(pointerTime(50, 100, 50, 50, RANGE)).toBeNull();
  });
});

describe('brushTimeRange', () => {
  it('maps both edges, whichever way the brush was dragged, extrapolating into the padding', () => {
    const brush = { startX: 150, endX: 0, active: true };
    expect(brushTimeRange(brush, 200, 50, 50, RANGE)).toEqual([-500, 1000]);
  });
  it('returns null on a collapsed plot', () => {
    expect(brushTimeRange({ startX: 0, endX: 10, active: true }, 100, 50, 50, RANGE)).toBeNull();
  });
});

describe('nearestIndex', () => {
  const t = (n: number) => n;
  it('returns the nearest item, the first one on a tie', () => {
    expect(nearestIndex([0, 10, 20], t, 12)).toBe(1);
    expect(nearestIndex([0, 10, 20], t, 15)).toBe(1);
  });
  it('returns -1 for an empty list', () => {
    expect(nearestIndex([], t, 5)).toBe(-1);
  });
});

type TestBrush = ZoomBrush & { tag: string };

function rectOf(width: number) {
  return { left: 10, width } as DOMRect;
}

function setup(overrides: Partial<Parameters<typeof useChartZoom<TestBrush>>[0]> = {}) {
  const el = { getBoundingClientRect: () => rectOf(200) } as unknown as HTMLDivElement;
  const setBrush = vi.fn();
  const onBrushZoom = vi.fn();
  const options = {
    chartRef: { current: el },
    brush: null as TestBrush | null,
    setBrush,
    createBrush: (x: number) => ({ startX: x, endX: x, active: true, tag: 't' }),
    paddingLeft: 50,
    paddingRight: 50,
    visibleRange: RANGE as TimeRange | null,
    onBrushZoom,
    ...overrides,
  };
  const { result } = renderHook(() => useChartZoom<TestBrush>(options));
  return { setBrush, onBrushZoom, result: result.current };
}

const mouse = (clientX: number) => ({ clientX, preventDefault: vi.fn() }) as unknown as MouseEvent;
const active = (startX: number, endX: number): TestBrush => ({ startX, endX, active: true, tag: 't' });

describe('useChartZoom', () => {
  it('pointer: position relative to the chart, or null before mount', () => {
    expect(setup().result.pointer(mouse(60))).toEqual({ xPx: 50, width: 200 });
    expect(setup({ chartRef: { current: null } }).result.pointer(mouse(60))).toBeNull();
  });

  it('startBrush: creates the brush at the pointer', () => {
    const { result, setBrush } = setup();
    const e = mouse(60);
    result.startBrush(e);
    expect(setBrush).toHaveBeenCalledWith(active(50, 50));
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it('startBrush: prevents default when asked, and does nothing before mount', () => {
    const { result, setBrush } = setup({ chartRef: { current: null }, preventDefault: true });
    const e = mouse(60);
    result.startBrush(e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(setBrush).not.toHaveBeenCalled();
  });

  it('dragBrush: extends an active brush', () => {
    const { result, setBrush } = setup({ brush: active(50, 50) });
    expect(result.dragBrush(120)).toBe(true);
    const update = setBrush.mock.calls[0][0];
    expect(update(active(50, 50))).toEqual(active(50, 120));
    expect(update(null)).toBeNull();
  });

  it('dragBrush: no-op without an active brush', () => {
    const { result, setBrush } = setup();
    expect(result.dragBrush(120)).toBe(false);
    expect(setBrush).not.toHaveBeenCalled();
  });

  it('endBrush: zooms to the brushed range, then clears the brush', () => {
    const { result, setBrush, onBrushZoom } = setup({ brush: active(100, 75) });
    result.endBrush();
    expect(onBrushZoom).toHaveBeenCalledWith(new Date(250), new Date(500));
    expect(setBrush).toHaveBeenCalledWith(null);
  });

  it.each([
    ['no brush', { brush: null }],
    ['a drag narrower than 5px', { brush: active(100, 104) }],
    ['no visible range', { brush: active(100, 150), visibleRange: null }],
    ['no chart element', { brush: active(100, 150), chartRef: { current: null } }],
    ['a collapsed plot', {
      brush: active(100, 150),
      chartRef: { current: { getBoundingClientRect: () => rectOf(0) } as unknown as HTMLDivElement },
    }],
  ])('endBrush: only clears the brush with %s', (_label, overrides) => {
    const { result, setBrush, onBrushZoom } = setup(overrides);
    result.endBrush();
    expect(onBrushZoom).not.toHaveBeenCalled();
    expect(setBrush).toHaveBeenCalledWith(null);
  });

  it('cancelBrush: clears only an active brush', () => {
    const idle = setup();
    idle.result.cancelBrush();
    expect(idle.setBrush).not.toHaveBeenCalled();
    const dragging = setup({ brush: active(1, 2) });
    dragging.result.cancelBrush();
    expect(dragging.setBrush).toHaveBeenCalledWith(null);
  });

  it('onZoomDomainChange: forwards to onContainerZoom unless a brush is active', () => {
    const domain = { x: [new Date(1), new Date(2)] as [Date, Date] };
    const onContainerZoom = vi.fn();
    setup({ onContainerZoom }).result.onZoomDomainChange(domain);
    expect(onContainerZoom).toHaveBeenCalledWith(domain);

    onContainerZoom.mockClear();
    setup({ onContainerZoom, brush: active(1, 2) }).result.onZoomDomainChange(domain);
    expect(onContainerZoom).not.toHaveBeenCalled();

    // Without a handler (a chart with no Victory zoom container) it is a no-op.
    expect(() => setup().result.onZoomDomainChange(domain)).not.toThrow();
  });
});
