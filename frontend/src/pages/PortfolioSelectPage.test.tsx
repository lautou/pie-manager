// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for PortfolioSelectPage
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';
import { queryResult } from '../../tests/utils/queries-mock';
import { makePortfolio } from '../../tests/utils/factories';
import type { User } from '../types';

// Mock react-router-dom
const mockNavigate = vi.fn();
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({}),
}));

// Mock PatternFly core
vi.mock('@patternfly/react-core', () => ({
  ...pfCoreStubs,
  // Modal overridden to expose role="dialog" and a close control
  Modal: ({ children, isOpen, onClose }: any) =>
    isOpen ? (
      <div data-testid="modal" role="dialog">
        <button onClick={onClose}>Close</button>
        {children}
      </div>
    ) : null,
  ModalHeader: ({ title }: any) => <div>{title}</div>,
  ModalBody: ({ children }: any) => <>{children}</>,
  ModalFooter: ({ children }: any) => <div>{children}</div>,
  ModalVariant: { small: 'small' },
}));

// Mock PatternFly icons
vi.mock('@patternfly/react-icons', () => pfIconStubs);

// Mock API queries
const mockUsePortfolios = vi.fn();
const mockCreatePortfolio = vi.fn();
const mockRenamePortfolio = vi.fn();
const mockDeletePortfolio = vi.fn();
const mockCreateDemoPortfolio = vi.fn();
const mockUseGitHubUpdateStatus = vi.fn();

vi.mock('../api/queries', () => ({
  usePortfolios: () => mockUsePortfolios(),
  useCreatePortfolio: () => ({ mutateAsync: mockCreatePortfolio, isPending: false }),
  useRenamePortfolio: () => ({ mutateAsync: mockRenamePortfolio, isPending: false }),
  useDeletePortfolio: () => ({ mutateAsync: mockDeletePortfolio, isPending: false }),
  useCreateDemoPortfolio: () => ({ mutateAsync: mockCreateDemoPortfolio, isPending: false }),
  useGitHubUpdateStatus: () => mockUseGitHubUpdateStatus(),
}));

// id 3 so a test catches a hardcoded or wrong id in a URL or an API call.
const mockPortfolio = makePortfolio({ id: 3, name: 'Portfolio 1', created_at: '2024-01-01T00:00:00Z' });

import PortfolioSelectPage from './PortfolioSelectPage';

const API_DETAIL_ERROR = { response: { data: { detail: { code: 'x.y', message: 'Boom' } } } };
const ERROR_CASES = [
  ['the API error message', API_DETAIL_ERROR, 'Boom'],
  ['"Erreur" when the error has no detail', new Error('Network error'), 'Erreur'],
] as const;

function setup(portfolios: User[] | undefined = [mockPortfolio]) {
  mockUsePortfolios.mockReturnValue(queryResult(portfolios));
  const user = userEvent.setup({ delay: null });
  render(<PortfolioSelectPage />);
  return user;
}

const dialog = () => screen.getByRole('dialog');
const inDialog = () => within(dialog());
const dialogButton = (label: string) => inDialog().getByText(label).closest('button')!;
const dialogInput = () => inDialog().getByRole('textbox');

/** Opens the create modal from the empty state (no portfolio) or the list footer. */
async function openCreate(user: ReturnType<typeof setup>, from: 'empty' | 'footer') {
  await user.click(screen.getByText(from === 'empty' ? 'Créer un portefeuille' : 'Nouveau portefeuille'));
}

async function openRename(user: ReturnType<typeof setup>) {
  await user.click(screen.getByText('Renommer'));
}

async function openDelete(user: ReturnType<typeof setup>) {
  await user.click(screen.getByText('Supprimer'));
}

async function openDemo(user: ReturnType<typeof setup>) {
  await user.click(screen.getByText('Générer un portefeuille de démonstration'));
}

/** Confirms a modal either with its confirm button or by pressing Enter in its input. */
async function confirm(user: ReturnType<typeof setup>, how: 'button' | 'Enter', label: string) {
  if (how === 'button') await user.click(dialogButton(label));
  else await user.type(dialogInput(), '{Enter}');
}

/** Closes the open modal with its Annuler button or its close (✕) control. */
async function dismiss(user: ReturnType<typeof setup>, how: 'Annuler' | 'Close') {
  await user.click(dialogButton(how));
}

describe('PortfolioSelectPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreatePortfolio.mockReset().mockResolvedValue({});
    mockRenamePortfolio.mockReset().mockResolvedValue({});
    mockDeletePortfolio.mockReset().mockResolvedValue({});
    mockCreateDemoPortfolio.mockReset();
    mockUseGitHubUpdateStatus.mockReturnValue({ data: undefined });
  });

  describe('app-wide pages', () => {
    const globalNav = () => screen.queryByRole('navigation', { name: 'Écrans communs à tous les portefeuilles' });

    it.each([
      ['Configuration générale', '/config'],
      ['Indicateurs macro', '/indicators'],
      ['Administration système', '/system'],
    ])('the "%s" button opens %s, with or without a portfolio', async (label, path) => {
      for (const portfolios of [[mockPortfolio], []]) {
        const user = setup(portfolios);
        // The shared CogIcon stub renders 'cog' before the label.
        await user.click(within(globalNav()!).getByRole('button', { name: new RegExp(`${label}$`) }));
        expect(mockNavigate).toHaveBeenLastCalledWith(path);
        cleanup();
      }
    });

    it('the buttons stay available when the portfolios fail to load, not while they load', () => {
      mockUsePortfolios.mockReturnValue({ data: [], isLoading: false, isError: true });
      const { unmount } = render(<PortfolioSelectPage />);
      expect(globalNav()).not.toBeNull();
      unmount();
      mockUsePortfolios.mockReturnValue({ data: undefined, isLoading: true, isError: false });
      render(<PortfolioSelectPage />);
      expect(globalNav()).toBeNull();
    });

    it.each([
      ['update_available', true],
      ['up_to_date', false],
    ])('Administration système shows the update badge only when an update is available (%s)', (status, shown) => {
      mockUseGitHubUpdateStatus.mockReturnValue({ data: { status } });
      setup();
      const button = within(globalNav()!).getByRole('button', { name: 'Administration système' });
      expect(within(button).queryByTestId('update-badge') !== null).toBe(shown);
    });
  });

  describe('loading states', () => {
    it('shows a spinner and nothing else while loading', () => {
      mockUsePortfolios.mockReturnValue({ data: undefined, isLoading: true, isError: false });
      render(<PortfolioSelectPage />);
      expect(screen.getByTestId('spinner')).toBeInTheDocument();
      expect(screen.queryByText('Aucun portefeuille')).toBeNull();
      expect(screen.queryByText('Erreur lors du chargement.')).toBeNull();
    });

    it('shows the load error message and no empty state when loading fails', () => {
      // A failed refetch can keep an earlier empty result: it must not read as "no portfolio".
      mockUsePortfolios.mockReturnValue({ data: [], isLoading: false, isError: true });
      render(<PortfolioSelectPage />);
      expect(screen.getByText('Erreur lors du chargement.')).toBeInTheDocument();
      expect(screen.queryByTestId('spinner')).toBeNull();
      expect(screen.queryByText('Aucun portefeuille')).toBeNull();
    });

    it('shows the empty state, without the portfolio list footer, when there is no portfolio', () => {
      setup([]);
      expect(screen.getByText('Aucun portefeuille')).toBeInTheDocument();
      expect(screen.getByText('Créer un portefeuille')).toBeInTheDocument();
      expect(screen.queryByText('Nouveau portefeuille')).toBeNull();
      expect(screen.queryByTestId('spinner')).toBeNull();
    });
  });

  describe('portfolio list', () => {
    it('shows each portfolio with its creation date and no empty state', () => {
      setup([mockPortfolio, makePortfolio({ id: 4, name: 'Portfolio 2' })]);
      expect(screen.getByText('Portfolio 1')).toBeInTheDocument();
      expect(screen.getByText('Portfolio 2')).toBeInTheDocument();
      expect(screen.getByText('Créé le 01 janvier 2024')).toBeInTheDocument();
      expect(screen.getAllByText(/^Créé le/)).toHaveLength(1);
      expect(screen.queryByText('Aucun portefeuille')).toBeNull();
    });

    it.each([
      ['null', null],
      ['an empty string', ''],
    ])('shows no creation date when created_at is %s', (_label, createdAt) => {
      setup([makePortfolio({ id: 5, name: 'TestPort', created_at: createdAt })]);
      expect(screen.getByText('TestPort')).toBeInTheDocument();
      expect(screen.queryByText(/Créé le/)).toBeNull();
    });

    it.each([
      ['the portfolio name', 'Portfolio 1', '/portfolio/3/dashboard'],
      ['Ouvrir', 'Ouvrir', '/portfolio/3/dashboard'],
      ['Importer', 'Importer', '/portfolio/3/import'],
    ])('clicking %s navigates to its page', async (_label, text, path) => {
      const user = setup();
      await user.click(screen.getByText(text));
      expect(mockNavigate).toHaveBeenCalledWith(path);
    });
  });

  describe('create modal', () => {
    it.each(['empty', 'footer'] as const)('opens the empty "Nouveau portefeuille" modal from the %s', async (from) => {
      const user = setup(from === 'empty' ? [] : [mockPortfolio]);
      await openCreate(user, from);
      expect(inDialog().getByText('Nouveau portefeuille')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Nom du portefeuille')).toHaveValue('');
    });

    it.each(['button', 'Enter'] as const)('creates the portfolio with its trimmed name and closes (%s)', async (how) => {
      const user = setup([]);
      await openCreate(user, 'empty');
      await user.type(dialogInput(), '  Mon Portfolio  ');
      await confirm(user, how, 'Créer');
      expect(mockCreatePortfolio).toHaveBeenCalledWith({ name: 'Mon Portfolio' });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('starts empty again after a successful creation', async () => {
      const user = setup([]);
      await openCreate(user, 'empty');
      await user.type(dialogInput(), 'Mon Portfolio');
      await confirm(user, 'button', 'Créer');
      await openCreate(user, 'empty');
      expect(dialogInput()).toHaveValue('');
    });

    it.each(['button', 'Enter'] as const)('does not create a portfolio with a blank name (%s)', async (how) => {
      const user = setup([]);
      await openCreate(user, 'empty');
      await user.type(dialogInput(), '   ');
      await confirm(user, how, 'Créer');
      expect(mockCreatePortfolio).not.toHaveBeenCalled();
      expect(dialog()).toBeInTheDocument();
    });

    it.each(ERROR_CASES)('shows %s in the modal when creation fails', async (_label, error, message) => {
      mockCreatePortfolio.mockRejectedValueOnce(error);
      const user = setup([]);
      await openCreate(user, 'empty');
      await user.type(dialogInput(), 'ErrorPortfolio');
      await confirm(user, 'button', 'Créer');
      expect(await inDialog().findByText(message)).toBeInTheDocument();
    });

    it.each(['Annuler', 'Close'] as const)('%s closes the modal, clears its error and creates nothing', async (how) => {
      mockCreatePortfolio.mockRejectedValueOnce(API_DETAIL_ERROR);
      const user = setup([]);
      await openCreate(user, 'empty');
      await user.type(dialogInput(), 'X');
      await confirm(user, 'button', 'Créer');
      await inDialog().findByText('Boom');
      await dismiss(user, how);
      expect(screen.queryByRole('dialog')).toBeNull();
      await openCreate(user, 'empty');
      expect(inDialog().queryByText('Boom')).toBeNull();
      expect(mockCreatePortfolio).toHaveBeenCalledTimes(1);
    });

    it('opening it from the list footer clears a name typed earlier', async () => {
      const user = setup();
      await openCreate(user, 'footer');
      await user.type(dialogInput(), 'Draft');
      await dismiss(user, 'Annuler');
      await openCreate(user, 'footer');
      expect(dialogInput()).toHaveValue('');
    });
  });

  describe('rename modal', () => {
    it('opens "Modifier le portefeuille" prefilled with the portfolio name', async () => {
      const user = setup();
      await openRename(user);
      expect(inDialog().getByText('Modifier le portefeuille')).toBeInTheDocument();
      expect(dialogInput()).toHaveValue('Portfolio 1');
    });

    it.each(['button', 'Enter'] as const)('renames the portfolio to the typed name and closes (%s)', async (how) => {
      const user = setup();
      await openRename(user);
      await user.clear(dialogInput());
      await user.type(dialogInput(), 'New Name');
      await confirm(user, how, 'Renommer');
      expect(mockRenamePortfolio).toHaveBeenCalledWith({ id: 3, name: 'New Name' });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('trims the typed name before renaming', async () => {
      const user = setup();
      await openRename(user);
      await user.clear(dialogInput());
      await user.type(dialogInput(), '  New Name  ');
      await confirm(user, 'button', 'Renommer');
      expect(mockRenamePortfolio).toHaveBeenCalledWith({ id: 3, name: 'New Name' });
    });

    it.each(['', '   '])('does not rename to a blank name (%j)', async (name) => {
      const user = setup();
      await openRename(user);
      await user.clear(dialogInput());
      if (name) await user.type(dialogInput(), name);
      await confirm(user, 'button', 'Renommer');
      expect(mockRenamePortfolio).not.toHaveBeenCalled();
      expect(dialog()).toBeInTheDocument();
    });

    it.each(ERROR_CASES)('shows %s in the modal when the rename fails', async (_label, error, message) => {
      mockRenamePortfolio.mockRejectedValueOnce(error);
      const user = setup();
      await openRename(user);
      await confirm(user, 'button', 'Renommer');
      expect(await inDialog().findByText(message)).toBeInTheDocument();
    });

    it.each(['Annuler', 'Close'] as const)('%s closes the modal, clears its error and renames nothing', async (how) => {
      mockRenamePortfolio.mockRejectedValueOnce(API_DETAIL_ERROR);
      const user = setup();
      await openRename(user);
      await confirm(user, 'button', 'Renommer');
      await inDialog().findByText('Boom');
      await dismiss(user, how);
      expect(screen.queryByRole('dialog')).toBeNull();
      await openRename(user);
      expect(inDialog().queryByText('Boom')).toBeNull();
      expect(mockRenamePortfolio).toHaveBeenCalledTimes(1);
    });
  });

  describe('delete modal', () => {
    it('opens with a warning naming the portfolio and a disabled confirm button', async () => {
      const user = setup();
      await openDelete(user);
      expect(inDialog().getByText('⚠ Supprimer le portefeuille')).toBeInTheDocument();
      expect(dialog()).toHaveTextContent('Saisissez Portfolio 1 pour confirmer :');
      expect(screen.getByRole('textbox', { name: 'Confirmer le nom du portefeuille' }))
        .toHaveAttribute('placeholder', 'Portfolio 1');
      expect(dialogButton('Supprimer définitivement')).toBeDisabled();
    });

    it.each([
      ['nothing', '', 'default', true],
      ['a wrong name', 'Wrong Name', 'error', true],
      ['the exact name', 'Portfolio 1', 'success', false],
    ])('typing %s marks the field %s', async (_label, typed, validated, disabled) => {
      const user = setup();
      await openDelete(user);
      if (typed) await user.type(dialogInput(), typed);
      expect(dialogInput()).toHaveAttribute('data-validated', validated);
      expect(dialogButton('Supprimer définitivement').disabled).toBe(disabled);
      expect(mockDeletePortfolio).not.toHaveBeenCalled();
    });

    it('deletes the portfolio once its exact name is typed, then closes and resets the field', async () => {
      const user = setup();
      await openDelete(user);
      await user.type(dialogInput(), 'Portfolio 1');
      await user.click(dialogButton('Supprimer définitivement'));
      expect(mockDeletePortfolio).toHaveBeenCalledWith(3);
      expect(screen.queryByRole('dialog')).toBeNull();
      await openDelete(user);
      expect(dialogInput()).toHaveValue('');
    });

    it.each([
      ['the API error message', API_DETAIL_ERROR, 'Boom'],
      ['"Erreur suppression" when the error has no detail', new Error('Network error'), 'Erreur suppression'],
    ] as const)('shows %s in the modal when the deletion fails, and keeps it open', async (_label, error, message) => {
      mockDeletePortfolio.mockRejectedValueOnce(error);
      const user = setup();
      await openDelete(user);
      await user.type(dialogInput(), 'Portfolio 1');
      await user.click(dialogButton('Supprimer définitivement'));
      expect(await inDialog().findByText(message)).toBeInTheDocument();
      expect(dialogInput()).toHaveValue('Portfolio 1');
    });

    it('reopening the modal after a failed deletion shows no stale error', async () => {
      mockDeletePortfolio.mockRejectedValueOnce(API_DETAIL_ERROR);
      const user = setup();
      await openDelete(user);
      await user.type(dialogInput(), 'Portfolio 1');
      await user.click(dialogButton('Supprimer définitivement'));
      await inDialog().findByText('Boom');
      await dismiss(user, 'Annuler');
      await openDelete(user);
      expect(inDialog().queryByText('Boom')).toBeNull();
    });

    it('blocks pasting into the confirmation field', async () => {
      const user = setup();
      await openDelete(user);
      expect(fireEvent.paste(dialogInput())).toBe(false);
    });

    it.each(['Annuler', 'Close'] as const)('%s closes the modal, resets the field and deletes nothing', async (how) => {
      const user = setup();
      await openDelete(user);
      await user.type(dialogInput(), 'Portfolio');
      await dismiss(user, how);
      expect(screen.queryByRole('dialog')).toBeNull();
      await openDelete(user);
      expect(dialogInput()).toHaveValue('');
      expect(mockDeletePortfolio).not.toHaveBeenCalled();
    });
  });

  describe('demo portfolio modal', () => {
    it.each([
      ['empty state', [] as User[]],
      ['portfolio list footer', [mockPortfolio]],
    ])('generating from the %s opens the created portfolio', async (_label, portfolios) => {
      mockCreateDemoPortfolio.mockResolvedValue({ id: 42, name: 'Démo' });
      const user = setup(portfolios);
      await openDemo(user);
      expect(inDialog().getByText('Portefeuille de démonstration')).toBeInTheDocument();
      await user.click(dialogButton('Générer'));
      expect(mockCreateDemoPortfolio).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith('/portfolio/42/dashboard');
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each(ERROR_CASES)('shows %s and stays on the page when generation fails', async (_label, error, message) => {
      mockCreateDemoPortfolio.mockRejectedValueOnce(error);
      const user = setup([]);
      await openDemo(user);
      await user.click(dialogButton('Générer'));
      expect(await inDialog().findByText(message)).toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it.each(['Annuler', 'Close'] as const)('%s closes the modal, clears its error and generates nothing more', async (how) => {
      mockCreateDemoPortfolio.mockRejectedValueOnce(API_DETAIL_ERROR);
      const user = setup([]);
      await openDemo(user);
      await user.click(dialogButton('Générer'));
      await inDialog().findByText('Boom');
      await dismiss(user, how);
      expect(screen.queryByRole('dialog')).toBeNull();
      // The empty state's create button does not reset the error itself: the dismissal must have.
      await openCreate(user, 'empty');
      expect(inDialog().queryByText('Boom')).toBeNull();
      expect(mockCreateDemoPortfolio).toHaveBeenCalledTimes(1);
    });
  });
});
