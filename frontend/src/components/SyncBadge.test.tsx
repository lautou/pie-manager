// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for SyncBadge component.
 *
 * SyncBadge renders null when useSyncStatus returns no data, and otherwise
 * shows a status icon + label derived from the SyncStatus object.
 *
 * Strategy:
 * - Mock useSyncStatus so no HTTP call is made.
 * - Mock PatternFly Tooltip to render its children directly (avoids jsdom issues).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '../../src/i18n';
import { formatSyncDateTime, type SyncStatus } from '../hooks/useSyncStatus';
import SyncBadge from './SyncBadge';
import { ui } from '../theme/uiColors';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@patternfly/react-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@patternfly/react-core')>();
  return {
    ...actual,
    // Render children directly, plus the tooltip content in a queryable node — real PatternFly
    // only shows content on hover, but tests need to inspect it without simulating that.
    Tooltip: ({ children, content }: { children: React.ReactNode; content?: React.ReactNode }) => (
      <>
        {children}
        <div data-testid="tooltip-content">{content}</div>
      </>
    ),
  };
});

const mockUseSyncStatus = vi.fn();

vi.mock('../hooks/useSyncStatus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hooks/useSyncStatus')>();
  return {
    ...actual,
    useSyncStatus: () => mockUseSyncStatus(),
  };
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSync(overrides: Partial<SyncStatus> = {}): SyncStatus {
  return {
    status: 'success',
    started_at: null,
    finished_at: null,
    total_tickers: 10,
    succeeded: 10,
    failed_tickers: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SyncBadge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when data is undefined (loading / error)', () => {
    mockUseSyncStatus.mockReturnValue({ data: undefined });
    const { container } = render(<SyncBadge />);
    expect(container.firstChild).toBeNull();
  });

  const FINISHED = '2024-03-05T10:30:00Z';
  const NOTE = "la synchronisation ne s'exécute que lorsque l'application est ouverte";
  const lastSync = () => `Dernière synchro : ${formatSyncDateTime(makeSync({ finished_at: FINISHED }))}`;

  it.each([
    ['running', [], '🔄', () => 'Synchronisation en cours…', ui.text.link, () => 'Synchronisation en cours…'],
    ['never', [], '⚪', () => 'Jamais synchronisé', ui.text.subtle, () => 'Jamais synchronisé'],
    ['success', [], '🟢', lastSync, ui.text.success, () => `Prix à jour (${NOTE})`],
    ['partial', ['AAPL', 'MSFT'], '🟡', lastSync, ui.text.warning, () => 'Échec de la synchronisation : AAPL, MSFT'],
    ['partial', [], '🟡', lastSync, ui.text.warning, lastSync],
    ['failed', [], '🔴', lastSync, ui.text.danger, () => 'Échec de la synchronisation'],
    ['unknown', [], '⚪', lastSync, ui.text.subtle, lastSync],
  ])('status "%s" (failed tickers %j) shows its icon, label, colour and tooltip', (status, failed, icon, label, color, tooltip) => {
    mockUseSyncStatus.mockReturnValue({
      data: makeSync({ status: status as SyncStatus['status'], finished_at: FINISHED, failed_tickers: failed as string[] }),
    });
    render(<SyncBadge />);
    const badge = screen.getByTestId('sync-badge');
    expect(badge.textContent).toBe(`${icon} ${label()}`);
    expect(badge.style.color).toBe(color);
    expect(badge).toHaveClass('cmn-sync-badge');
    expect(screen.getByTestId('tooltip-content').textContent).toBe(tooltip());
  });
});
