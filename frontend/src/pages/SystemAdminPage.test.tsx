// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for SystemAdminPage: price sync, backup / restore and snapshot recompute cards.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { localDateStr } from '../utils/format';

vi.mock('react-router-dom', () => ({
  useParams: () => ({}),
  useNavigate: () => vi.fn(),
}));

const mockInvalidateQueries = vi.fn();
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));

vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  Modal: ({ children, isOpen }: any) => (isOpen ? <div data-testid="modal">{children}</div> : null),
  ModalVariant: { medium: 'medium', large: 'large', small: 'small' },
}));

vi.mock('@patternfly/react-icons', () => pfIconStubs);

vi.mock('../components/FrDatePicker', () => ({
  default: ({ value, onChange }: any) => (
    <input type="date" value={value} onChange={(e) => onChange?.(e.target.value)} />
  ),
}));

vi.mock('../api/client', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn().mockResolvedValue({ data: {} }),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockTriggerRecompute = vi.fn();
const mockGetTaskStatus = vi.fn();
vi.mock('../api/queries', async (importOriginal) => ({
  // Real API functions (refreshPrices, restoreBackup, invalidateLiveData) on the mocked apiClient.
  ...(await importOriginal<object>()),
  triggerRecompute: (...args: any[]) => mockTriggerRecompute(...args),
  getTaskStatus: (...args: any[]) => mockGetTaskStatus(...args),
}));

const mockUseSyncStatus = vi.fn();
vi.mock('../hooks/useSyncStatus', () => ({
  useSyncStatus: (...args: any[]) => mockUseSyncStatus(...args),
  formatSyncDateTime: () => '10:00',
}));

import apiClient from '../api/client';
import SystemAdminPage from './SystemAdminPage';

const syncStatus = (overrides: Record<string, unknown> = {}) => ({
  data: { status: 'success', failed_tickers: [], started_at: null, finished_at: null, total_tickers: 5, succeeded: 5, ...overrides },
});

beforeEach(() => {
  vi.clearAllMocks();
  // Drop any one-time value a previous test queued but never consumed.
  vi.mocked(apiClient.post).mockReset().mockResolvedValue({ data: {} });
  mockUseSyncStatus.mockReturnValue(syncStatus());
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Advances fake time (0 = none), then lets pending promise callbacks (mock resolutions,
 *  awaits in handlers) run, all inside act(). */
const flush = async (ms = 0) => {
  await act(async () => {
    if (ms) vi.advanceTimersByTime(ms);
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
};

const fileInput = (container: HTMLElement) => container.querySelector('input[type="file"]') as HTMLInputElement;
const chooseFile = (container: HTMLElement, file: File | null) => {
  Object.defineProperty(fileInput(container), 'files', {
    value: file ? { 0: file, length: 1, item: () => file } : { length: 0, item: () => null },
    configurable: true,
  });
  fireEvent.change(fileInput(container));
};
const backupFile = () => new File(['-- SQL backup'], 'backup.dump', { type: 'application/octet-stream' });
const restoreCalls = () => vi.mocked(apiClient.post).mock.calls.filter(c => c[0] === '/api/admin/restore');

const dateInputs = () => document.querySelectorAll('input[type="date"]') as NodeListOf<HTMLInputElement>;
const syncButton = () => screen.getByText(/Synchroniser maintenant|Synchronisation en cours…/).closest('button')!;
const runButton = () => screen.getByText(/Lancer le recalcul|Chargement…/).closest('button')!;
/** Clicks "Lancer le recalcul" under fake timers and runs the first status poll (1s later). */
const runRecomputeAndPoll = async () => {
  vi.useFakeTimers();
  render(<SystemAdminPage />);
  fireEvent.click(screen.getByText('Lancer le recalcul'));
  await flush();
  await flush(1000);
};

describe('SystemAdminPage — layout and price sync', () => {
  it('renders the title and its price sync, backup and recompute cards', () => {
    render(<SystemAdminPage />);
    expect(screen.getByText('Administration système')).toBeInTheDocument();
    expect(screen.getByText('Synchronisation des prix')).toBeInTheDocument();
    expect(screen.getByText('Sauvegarde et restauration')).toBeInTheDocument();
    expect(screen.getByText('Recalcul des snapshots')).toBeInTheDocument();
  });

  it('shows the last sync time, without a failure note when every ticker succeeded', () => {
    render(<SystemAdminPage />);
    expect(screen.getByText('Dernière synchro : 10:00')).toBeInTheDocument();
    expect(screen.queryByText(/Échec :/)).toBeNull();
  });

  it('lists the tickers whose last sync failed', () => {
    mockUseSyncStatus.mockReturnValue(syncStatus({ status: 'partial', failed_tickers: ['AAPL', 'TSLA'], finished_at: '2026-01-01T10:00:00Z' }));
    render(<SystemAdminPage />);
    expect(screen.getByText('— Échec : AAPL, TSLA')).toBeInTheDocument();
  });

  it('shows no last sync line when prices were never synced', () => {
    mockUseSyncStatus.mockReturnValue(syncStatus({ status: 'never' }));
    render(<SystemAdminPage />);
    expect(screen.queryByText(/Dernière synchro/)).toBeNull();
  });

  it('a sync already running shows a disabled "Synchronisation en cours…" button', () => {
    mockUseSyncStatus.mockReturnValue(syncStatus({ status: 'running' }));
    render(<SystemAdminPage />);
    expect(syncButton()).toHaveTextContent('Synchronisation en cours…');
    expect(syncButton()).toBeDisabled();
  });

  it('a manual sync posts the refresh, stays busy 4s, then refreshes the live data and re-enables the button', async () => {
    vi.useFakeTimers();
    render(<SystemAdminPage />);
    fireEvent.click(syncButton());
    await flush();
    expect(apiClient.post).toHaveBeenCalledWith('/api/admin/refresh-prices');
    expect(syncButton()).toHaveTextContent('Synchronisation en cours…');
    expect(syncButton()).toBeDisabled();
    expect(mockInvalidateQueries).not.toHaveBeenCalled();

    await flush(3999);
    expect(mockInvalidateQueries).not.toHaveBeenCalled();
    expect(syncButton()).toBeDisabled();
    await flush(1);
    expect(mockInvalidateQueries).toHaveBeenCalled();
    expect(syncButton()).toHaveTextContent('Synchroniser maintenant');
    expect(syncButton()).toBeEnabled();
  });

  it('a failed sync request shows the error and re-enables the button at once, without refreshing anything', async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce({ response: { data: { detail: 'Worker unavailable' } } });
    vi.useFakeTimers();
    render(<SystemAdminPage />);
    fireEvent.click(syncButton());
    await flush();
    expect(screen.getByTestId('alert-danger')).toHaveTextContent('Worker unavailable');
    expect(syncButton()).toHaveTextContent('Synchroniser maintenant');
    expect(syncButton()).toBeEnabled();
    expect(vi.getTimerCount()).toBe(0);
    expect(mockInvalidateQueries).not.toHaveBeenCalled();
  });
});

describe('SystemAdminPage — backup', () => {
  it('downloading a backup clicks a link to /api/admin/backup named after today', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const appendSpy = vi.spyOn(document.body, 'appendChild');
    const user = userEvent.setup({ delay: null });
    render(<SystemAdminPage />);
    await user.click(screen.getByText('Télécharger une sauvegarde'));
    const link = appendSpy.mock.calls.map(c => c[0]).find(n => n instanceof HTMLAnchorElement) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/api/admin/backup');
    expect(link.download).toBe(`pie_backup_${new Date().toISOString().slice(0, 10)}.dump`);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(document.body.contains(link)).toBe(false);
  });

  it('a failure starting the download shows a danger message', async () => {
    const realAppend = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, 'appendChild').mockImplementation((node: any) => {
      if (node instanceof HTMLAnchorElement) throw new Error('download blocked');
      return realAppend(node);
    });
    const user = userEvent.setup({ delay: null });
    render(<SystemAdminPage />);
    await user.click(screen.getByText('Télécharger une sauvegarde'));
    expect(screen.getByText('Sauvegarde et restauration : Error: download blocked')).toBeInTheDocument();
  });
});

describe('SystemAdminPage — restore', () => {
  it('"Restaurer une sauvegarde" opens the hidden file picker', async () => {
    const user = userEvent.setup({ delay: null });
    const { container } = render(<SystemAdminPage />);
    const clickSpy = vi.spyOn(fileInput(container), 'click');
    await user.click(screen.getByText('Restaurer une sauvegarde'));
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it('choosing a file asks for confirmation naming it; confirming uploads it, reports success and empties the picker', async () => {
    const user = userEvent.setup({ delay: null });
    const { container } = render(<SystemAdminPage />);
    const file = backupFile();
    chooseFile(container, file);
    const valueSetter = vi.spyOn(fileInput(container), 'value', 'set');
    const modal = screen.getByTestId('modal');
    expect(modal).toHaveTextContent('Restaurer la base depuis "backup.dump" ?');
    await user.click(within(modal).getByRole('button', { name: 'Confirmer' }));
    expect(restoreCalls()).toHaveLength(1);
    const [, form] = restoreCalls()[0];
    expect((form as FormData).get('file')).toBe(file);
    const success = await screen.findByTestId('alert-success');
    expect(success).toHaveTextContent(/^Restaurer une sauvegardeRestauration réussie/);
    expect(screen.queryByTestId('modal')).toBeNull();
    expect(valueSetter).toHaveBeenCalledWith('');
    // A restore replaces every table: every cached query is refreshed.
    expect(mockInvalidateQueries).toHaveBeenCalledWith();
  });

  it('cancelling the confirmation uploads nothing and empties the picker', async () => {
    const user = userEvent.setup({ delay: null });
    const { container } = render(<SystemAdminPage />);
    chooseFile(container, backupFile());
    const valueSetter = vi.spyOn(fileInput(container), 'value', 'set');
    await user.click(within(screen.getByTestId('modal')).getByRole('button', { name: 'Annuler' }));
    expect(restoreCalls()).toHaveLength(0);
    expect(screen.queryByTestId('modal')).toBeNull();
    expect(valueSetter).toHaveBeenCalledWith('');
  });

  it('closing the file picker without a file asks nothing', () => {
    const { container } = render(<SystemAdminPage />);
    chooseFile(container, null);
    expect(screen.queryByTestId('modal')).toBeNull();
  });

  it.each([
    ['the API detail', { response: { data: { detail: 'DB restore failed' } } }, 'DB restore failed'],
    ['the error itself when it has no detail', new Error('Restore failed'), 'Error: Restore failed'],
  ])('a failed restore shows %s in a danger alert', async (_case, rejection, expected) => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(rejection);
    const user = userEvent.setup({ delay: null });
    const { container } = render(<SystemAdminPage />);
    chooseFile(container, backupFile());
    await user.click(screen.getByText('Confirmer'));
    const alert = await screen.findByTestId('alert-danger');
    expect(alert.textContent).toBe(`Une erreur est survenue${expected}`);
  });

  it('a restore that finishes after the page unmounted does not fail', async () => {
    let finishRestore!: (v: unknown) => void;
    vi.mocked(apiClient.post).mockReturnValueOnce(new Promise((r) => { finishRestore = r; }) as any);
    const user = userEvent.setup({ delay: null });
    const { container, unmount } = render(<SystemAdminPage />);
    chooseFile(container, backupFile());
    await user.click(screen.getByText('Confirmer'));
    expect(restoreCalls()).toHaveLength(1);

    // The file input is gone once unmounted; the finally block must skip resetting it.
    unmount();
    await act(async () => { finishRestore({ data: {} }); });
  });
});

describe('SystemAdminPage — snapshot recompute', () => {
  it('the date range defaults to 2024-01-01 through yesterday', () => {
    render(<SystemAdminPage />);
    expect(dateInputs()[0]).toHaveValue('2024-01-01');
    expect(dateInputs()[1]).toHaveValue(localDateStr(-1));
  });

  it('an end date up to yesterday is applied, a later one is ignored', () => {
    render(<SystemAdminPage />);
    fireEvent.change(dateInputs()[1], { target: { value: '2020-01-01' } });
    expect(dateInputs()[1]).toHaveValue('2020-01-01');
    fireEvent.change(dateInputs()[1], { target: { value: '2099-12-31' } });
    expect(dateInputs()[1]).toHaveValue('2020-01-01');
  });

  it.each([0, 1])('clearing date field %i disables the run button', (index) => {
    render(<SystemAdminPage />);
    expect(runButton()).toBeEnabled();
    fireEvent.change(dateInputs()[index], { target: { value: '' } });
    expect(runButton()).toBeDisabled();
  });

  it('running sends the chosen date range and shows the button as loading', async () => {
    mockTriggerRecompute.mockReturnValue(new Promise(() => {}));
    render(<SystemAdminPage />);
    fireEvent.change(dateInputs()[0], { target: { value: '2024-06-01' } });
    fireEvent.change(dateInputs()[1], { target: { value: '2024-06-30' } });
    fireEvent.click(screen.getByText('Lancer le recalcul'));
    expect(mockTriggerRecompute).toHaveBeenCalledWith('2024-06-01', '2024-06-30');
    expect(runButton()).toHaveTextContent('Chargement…');
    expect(runButton()).toBeDisabled();
  });

  it.each([
    ['the API detail', { response: { data: { detail: 'Range too long' } } }, 'Range too long'],
    ['a generic message for an error without detail', new Error('Network error'), 'Une erreur est survenue'],
    ['a generic message for a non-Error rejection', 'plain string error', 'Une erreur est survenue'],
  ])('a failed start shows %s and re-enables the button', async (_case, rejection, expected) => {
    mockTriggerRecompute.mockRejectedValue(rejection);
    const user = userEvent.setup({ delay: null });
    render(<SystemAdminPage />);
    await user.click(screen.getByText('Lancer le recalcul'));
    const alert = await screen.findByTestId('alert-danger');
    expect(alert.textContent).toBe(`Une erreur est survenue${expected}`);
    expect(runButton()).toHaveTextContent('Lancer le recalcul');
    expect(runButton()).toBeEnabled();
  });

  it('a PENDING task shows "En attente de démarrage…" and is polled again 2s later', async () => {
    mockTriggerRecompute.mockResolvedValue('task-pending');
    mockGetTaskStatus.mockResolvedValue({ task_id: 'task-pending', state: 'PENDING', current: 0, total: 0 });
    await runRecomputeAndPoll();
    expect(mockGetTaskStatus).toHaveBeenCalledWith('task-pending');
    expect(screen.getByText('En attente de démarrage…')).toBeInTheDocument();
    expect(screen.getByTestId('progress')).toHaveTextContent('0%');
    await flush(2000);
    expect(mockGetTaskStatus).toHaveBeenCalledTimes(2);
    expect(runButton()).toBeDisabled();
  });

  it.each([
    ['its date', '2024-06-15', 3, 'Traitement : 2024-06-15 (3/10)', '30%'],
    ['an empty date when it has none', null, 5, 'Traitement :  (5/10)', '50%'],
  ])('a PROGRESS task shows its progress with %s', async (_case, date, current, text, pct) => {
    mockTriggerRecompute.mockResolvedValue('task-progress');
    mockGetTaskStatus.mockResolvedValue({ task_id: 'task-progress', state: 'PROGRESS', current, total: 10, date });
    await runRecomputeAndPoll();
    expect(screen.getByText((_, el) => el?.classList.contains('adm-progress-text') === true && el.textContent === text)).toBeInTheDocument();
    expect(screen.getByTestId('progress')).toHaveTextContent(pct);
  });

  it('a SUCCESS task shows the success alert, stops polling and re-enables the button', async () => {
    mockTriggerRecompute.mockResolvedValue('task-success');
    mockGetTaskStatus.mockResolvedValue({ task_id: 'task-success', state: 'SUCCESS', current: 10, total: 10 });
    await runRecomputeAndPoll();
    expect(screen.getByText('Recalcul terminé avec succès')).toBeInTheDocument();
    expect(screen.queryByText(/Erreur :/)).toBeNull();
    expect(screen.queryByTestId('progress')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(runButton()).toBeEnabled();
    // The recomputed snapshots feed the history, TWRR and dashboard.
    expect(mockInvalidateQueries.mock.calls).toEqual([[{ queryKey: ['snapshots'] }], [{ queryKey: ['dashboard'] }]]);
  });

  it('a failed status request shows the error and re-enables the button instead of polling forever', async () => {
    mockTriggerRecompute.mockResolvedValue('task-lost');
    mockGetTaskStatus.mockRejectedValue({ response: { data: { detail: 'Task not found' } } });
    await runRecomputeAndPoll();
    expect(screen.getByTestId('alert-danger')).toHaveTextContent('Task not found');
    expect(vi.getTimerCount()).toBe(0);
    expect(runButton()).toBeEnabled();
    expect(mockInvalidateQueries).not.toHaveBeenCalled();
  });

  it('a FAILURE task shows its error, not the success alert', async () => {
    mockTriggerRecompute.mockResolvedValue('task-fail');
    mockGetTaskStatus.mockResolvedValue({ task_id: 'task-fail', state: 'FAILURE', current: 3, total: 10, error: 'DB crash' });
    await runRecomputeAndPoll();
    expect(screen.getByText('Erreur : DB crash')).toBeInTheDocument();
    expect(screen.queryByText('Recalcul terminé avec succès')).toBeNull();
    expect(runButton()).toBeEnabled();
    expect(mockInvalidateQueries).not.toHaveBeenCalled();
  });
});

describe('SystemAdminPage — timers are cleared on unmount (#180)', () => {
  beforeEach(() => {
    mockUseSyncStatus.mockReturnValue(syncStatus({ total_tickers: 0, succeeded: 0 }));
    vi.useFakeTimers();
  });

  it('stops polling a still-PENDING recompute task once the page unmounts', async () => {
    mockTriggerRecompute.mockResolvedValue('task-unmount');
    mockGetTaskStatus.mockResolvedValue({ task_id: 'task-unmount', state: 'PENDING', current: 0, total: 0 });
    const { unmount } = render(<SystemAdminPage />);

    fireEvent.click(screen.getByText('Lancer le recalcul'));
    await flush();
    await flush(1000); // first poll
    expect(mockGetTaskStatus).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1); // next poll scheduled

    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await flush(10_000);
    expect(mockGetTaskStatus).toHaveBeenCalledTimes(1);
  });

  it('does not schedule a new poll when a status request resolves after unmount', async () => {
    mockTriggerRecompute.mockResolvedValue('task-late');
    let resolveStatus!: (v: unknown) => void;
    mockGetTaskStatus.mockReturnValue(new Promise((r) => { resolveStatus = r; }));
    const { unmount } = render(<SystemAdminPage />);

    fireEvent.click(screen.getByText('Lancer le recalcul'));
    await flush();
    await flush(1000); // poll starts, request in flight
    unmount();
    resolveStatus({ task_id: 'task-late', state: 'PENDING', current: 0, total: 0 });
    await flush();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels the post-sync refresh once the page unmounts', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({});
    const { unmount } = render(<SystemAdminPage />);

    fireEvent.click(screen.getByText('Synchroniser maintenant'));
    await flush();
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
