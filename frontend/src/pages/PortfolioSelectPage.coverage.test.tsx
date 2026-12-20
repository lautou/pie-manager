// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * PortfolioSelectPage guards that the real UI makes unreachable: a delete confirmed with the
 * wrong name (the button is normally disabled) and a rename keystroke after the modal closed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makePortfolio } from '../../tests/utils/factories';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({}),
}));

// Every TextInput's latest props, so a test can call a handler left over from a closed modal.
const textInputs = vi.hoisted(() => ({ props: [] as any[] }));

vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  TextInput: (props: any) => {
    textInputs.props.push(props);
    return pfCoreStubs.TextInput(props);
  },
  // Override Button to NOT apply disabled so that onClick always fires.
  // This lets us test the early-return guard inside handleDelete itself.
  Button: ({ children, onClick, isLoading, isDisabled, variant }: any) => (
    <button
      onClick={onClick}
      data-disabled={String(isDisabled)}
      data-loading={String(!!isLoading)}
      data-variant={variant}
    >
      {children}
    </button>
  ),
  Modal: ({ children, isOpen, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal" role="dialog">
        <button onClick={onClose}>Close</button>
        {children}
      </div>
    ) : null,
  ModalHeader: ({ title }: any) => <div>{title}</div>,
  ModalBody: ({ children }: any) => <>{children}</>,
  ModalFooter: ({ children }: any) => <div data-testid="modal-actions">{children}</div>,
  ModalVariant: { small: 'small' },
}));

vi.mock('@patternfly/react-icons', () => pfIconStubs);

const mockUsePortfolios = vi.fn();
const mockDeletePortfolio = vi.fn();

vi.mock('../api/queries', () => ({
  usePortfolios: () => mockUsePortfolios(),
  useCreatePortfolio: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRenamePortfolio: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeletePortfolio: () => ({ mutateAsync: mockDeletePortfolio, isPending: false }),
  useCreateDemoPortfolio: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useGitHubUpdateStatus: () => ({ data: undefined }),
}));

const mockPortfolio = makePortfolio({ name: 'Portfolio 1', created_at: '2024-01-01T00:00:00Z' });

import PortfolioSelectPage from './PortfolioSelectPage';

describe('PortfolioSelectPage — guards behind the UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDeletePortfolio.mockReset().mockResolvedValue({});
    mockUsePortfolios.mockReturnValue(queryResult([mockPortfolio]));
  });

  it('confirming a deletion with the wrong name deletes nothing, even when the button is clickable', async () => {
    // This file's Button stub never disables, so the click reaches handleDelete's own guard.
    const user = userEvent.setup({ delay: null });
    render(<PortfolioSelectPage />);

    await user.click(screen.getByText('Supprimer'));
    await user.type(screen.getByRole('textbox', { name: 'Confirmer le nom du portefeuille' }), 'WrongName');
    const deleteBtn = screen.getByText('Supprimer définitivement');
    expect(deleteBtn).toHaveAttribute('data-disabled', 'true');
    await user.click(deleteBtn);

    expect(mockDeletePortfolio).not.toHaveBeenCalled();
    expect(screen.getByTestId('modal')).toBeInTheDocument();
  }, 10000);

  it('a rename keystroke handled after the modal closed leaves it closed', async () => {
    const user = userEvent.setup({ delay: null });
    render(<PortfolioSelectPage />);
    await user.click(screen.getByText('Renommer'));
    const renameInput = textInputs.props.filter((p) => p.value === 'Portfolio 1').pop();
    await user.click(screen.getByText('Annuler'));
    expect(screen.queryByTestId('modal')).not.toBeInTheDocument();

    // A stale onChange (e.g. a keystroke racing the close) must not bring the modal back.
    act(() => renameInput.onChange({}, 'Late'));
    expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
  }, 10000);
});
