// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Tests for TransactionImportPage
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../tests/utils/patternfly-mocks';

vi.mock('react-router-dom', () => ({
  useParams: () => ({ portfolioId: '1' }),
}));

vi.mock('@patternfly/react-core', () => pfCoreStubs);
vi.mock('@patternfly/react-table', () => pfTableStubs);
vi.mock('@patternfly/react-icons', () => pfIconStubs);

const mockUseValidateImport = vi.fn();
const mockUseCommitImport = vi.fn();

vi.mock('../api/queries', () => ({
  useValidateImport: () => mockUseValidateImport(),
  useCommitImport: () => mockUseCommitImport(),
}));

import TransactionImportPage from './TransactionImportPage';

const okRow = {
  row_number: 2, status: 'ok', sens: 'Achat',
  resolved: {
    portfolio_id: 1, account_id: 1, portfolio_name: 'Portfolio1', account_name: 'Degiro',
    date: '2026-01-05', type: 'Actif', operation: 'Achat', ticker: 'EXA3.DE',
    currency: 'EUR', exchange_rate: 1, quantity: -10, unit_price: 45.2,
    fees: [{ ticker: 'FRAIS.COURTAGE.EUR', amount: 2.5, currency: 'EUR' }], linked_to_row: null,
  },
  errors: [], warnings: [], duplicate_of: null,
};

const errorRow = {
  row_number: 3, status: 'error', sens: 'Bourse', resolved: null,
  errors: [
    { code: 'import.invalid_sens', message: "Invalid Sens 'Bourse'.", params: { sens: 'Bourse', allowed: 'Achat, Vente' } },
    { code: 'import.not_a_known_code', message: 'Untranslated fallback.', params: {} },
  ],
  warnings: [], duplicate_of: null,
};

const dbDuplicateRow = {
  row_number: 4, status: 'duplicate', sens: 'Vente',
  resolved: {
    portfolio_id: 1, account_id: 1, portfolio_name: 'Portfolio1', account_name: 'Degiro',
    date: '2026-01-06', type: 'Actif', operation: 'Vente', ticker: 'EXA3.DE',
    currency: 'EUR', exchange_rate: 1, quantity: 5, unit_price: 47.1,
    fees: [], linked_to_row: null,
  },
  errors: [], warnings: [], duplicate_of: { kind: 'db', transaction_id: 42, row_number: null },
};

const fileDuplicateRow = {
  row_number: 5, status: 'duplicate', sens: 'Achat',
  resolved: {
    portfolio_id: 1, account_id: 1, portfolio_name: 'Portfolio1', account_name: 'Degiro',
    date: '2026-01-05', type: 'Actif', operation: 'Achat', ticker: 'EXA3.DE',
    currency: 'EUR', exchange_rate: 1, quantity: -10, unit_price: 45.2,
    fees: [{ ticker: 'FRAIS.COURTAGE.EUR', amount: 2.5, currency: 'EUR' }], linked_to_row: null,
  },
  errors: [], warnings: [], duplicate_of: { kind: 'file', transaction_id: null, row_number: 2 },
};

const warningRow = {
  row_number: 6, status: 'ok', sens: 'Achat',
  resolved: {
    portfolio_id: 1, account_id: 1, portfolio_name: 'Portfolio1', account_name: 'Degiro',
    date: '2026-01-05', type: 'Actif', operation: 'Achat', ticker: 'EXA3.DE',
    currency: 'EUR', exchange_rate: 1, quantity: -10, unit_price: 45.2,
    fees: [{ ticker: 'FRAIS.TTF.EUR', amount: 1.5, currency: 'EUR' }], linked_to_row: null,
  },
  errors: [], warnings: [{ code: 'import.ttf_not_eligible', message: 'TTF not eligible.', params: { ticker: 'EXA3.DE' } }],
  duplicate_of: null,
};

/** The text of each cell of the preview row for a file row number (the checkbox cell first). */
function rowCells(container: HTMLElement, rowNumber: number) {
  const tr = container.querySelector(`#import-include-${rowNumber}`)!.closest('tr')!;
  return Array.from(tr.querySelectorAll('td')).map((td) => td.textContent);
}

/** The colour of the status label in the preview row for a file row number. */
function statusColor(container: HTMLElement, rowNumber: number) {
  const tr = container.querySelector(`#import-include-${rowNumber}`)!.closest('tr')!;
  return tr.querySelector('[data-testid="label"]')!.getAttribute('data-color');
}

function selectFile(input: HTMLInputElement, file: File | null) {
  Object.defineProperty(input, 'files', { value: file ? [file] : [], configurable: true });
  fireEvent.change(input);
}

describe('TransactionImportPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseValidateImport.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
    mockUseCommitImport.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  });

  it('renders title and action buttons, with no preview, alert or spinner before a file is chosen', () => {
    render(<TransactionImportPage />);
    expect(screen.getByText('Import de transactions')).toBeInTheDocument();
    expect(screen.getByText('Télécharger le modèle')).toBeInTheDocument();
    expect(screen.getByText('Sélectionner un fichier Excel (.xlsx)').closest('button')).not.toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Validation en cours…')).toBeNull();
    expect(screen.queryByText(/Importer les lignes sélectionnées/)).toBeNull();
  });

  it('clicking "Télécharger le modèle" creates and clicks a download anchor', () => {
    const appendSpy = vi.spyOn(document.body, 'appendChild');
    const removeSpy = vi.spyOn(document.body, 'removeChild');
    render(<TransactionImportPage />);
    fireEvent.click(screen.getByText('Télécharger le modèle'));
    const anchorCall = appendSpy.mock.calls.find((call) => (call[0] as HTMLElement).tagName === 'A');
    expect(anchorCall).toBeDefined();
    const anchor = anchorCall![0] as HTMLAnchorElement;
    expect(anchor.href).toContain('/api/transactions/import/template/modele_import_transactions.xlsx');
    expect(anchor.download).toBe('modele_import_transactions.xlsx');
    expect(removeSpy).toHaveBeenCalledWith(anchor);
  });

  it('clicking "Sélectionner un fichier" triggers the hidden file input', () => {
    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const clickSpy = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByText('Sélectionner un fichier Excel (.xlsx)'));
    expect(clickSpy).toHaveBeenCalled();
  });

  it('selecting no file (files empty) is a no-op', () => {
    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    selectFile(input, null);
    expect(mockUseValidateImport().mutateAsync).not.toHaveBeenCalled();
  });

  it('selecting a file validates it and renders the preview table with per-status rows', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      rows: [okRow, errorRow, dbDuplicateRow, fileDuplicateRow],
      summary: { total_rows: 4, ok: 1, errors: 1, duplicates: 2 },
    });
    mockUseValidateImport.mockReturnValue({ mutateAsync, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['dummy'], 'import.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    selectFile(input, file);

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(file));
    await waitFor(() => expect(screen.getByText('1 valide(s) / 1 erreur(s) / 2 doublon(s)')).toBeInTheDocument());

    expect(rowCells(container, 2)).toEqual([
      '', '2', 'OK', 'Achat', 'Portfolio1', 'Degiro', 'EXA3.DE', '05/01/2026', '-10', '45,2', 'EUR',
      'FRAIS.COURTAGE.EUR 2,5 EUR', '',
    ]);
    expect(rowCells(container, 3)).toEqual([
      '', '3', 'Erreur', 'Bourse', '—', '—', '—', '—', '—', '—', '—', '—',
      'Sens « Bourse » invalide, valeurs autorisées : Achat, Vente. Untranslated fallback.',
    ]);
    expect(rowCells(container, 4)[12]).toBe('Doublon de la transaction #42');
    expect(rowCells(container, 4)[11]).toBe('—');
    expect(rowCells(container, 5)[12]).toBe('Doublon de la ligne 2 du fichier');
    expect([2, 3, 4, 5].map((n) => statusColor(container, n))).toEqual(['green', 'red', 'orange', 'orange']);
  });

  it('a duplicate row without its original shows no detail', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ rows: [{ ...dbDuplicateRow, duplicate_of: null }] });
    mockUseValidateImport.mockReturnValue({ mutateAsync, isPending: false });

    const { container } = render(<TransactionImportPage />);
    selectFile(container.querySelector('input[type="file"]') as HTMLInputElement, new File(['x'], 'import.xlsx'));

    await waitFor(() => expect(screen.getByText('0 valide(s) / 0 erreur(s) / 1 doublon(s)')).toBeInTheDocument());
    expect(rowCells(container, 4)[12]).toBe('');
  });

  it('shows a validating spinner and disables the file button while validation is pending', () => {
    mockUseValidateImport.mockReturnValue({ mutateAsync: vi.fn(), isPending: true });
    render(<TransactionImportPage />);
    expect(screen.getByText('Validation en cours…')).toBeInTheDocument();
    const fileButton = screen.getByText('Sélectionner un fichier Excel (.xlsx)').closest('button')!;
    expect(fileButton).toBeDisabled();
    expect(fileButton).toHaveAttribute('data-loading', 'true');
  });

  it('shows an error alert when validation fails with a structured API error', async () => {
    const mutateAsync = vi.fn().mockRejectedValue({ response: { data: { detail: 'Feuille Transactions introuvable' } } });
    mockUseValidateImport.mockReturnValue({ mutateAsync, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    selectFile(input, new File(['x'], 'bad.xlsx'));

    const alert = await screen.findByTestId('alert-danger');
    expect(alert).toHaveTextContent('Une erreur est survenue');
    expect(alert).toHaveTextContent('Feuille Transactions introuvable');
  });

  it('choosing another file clears the previous error and empties the file input', async () => {
    const mutateAsync = vi.fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ rows: [okRow] });
    mockUseValidateImport.mockReturnValue({ mutateAsync, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    selectFile(input, new File(['x'], 'bad.xlsx'));
    await screen.findByText('Error: network down');

    const valueSetter = vi.spyOn(input, 'value', 'set');
    selectFile(input, new File(['x'], 'good.xlsx'));
    expect(valueSetter).toHaveBeenCalledWith('');
    await waitFor(() => expect(screen.getByText('1 valide(s) / 0 erreur(s) / 0 doublon(s)')).toBeInTheDocument());
    expect(screen.queryByTestId('alert-danger')).toBeNull();
  });

  it('shows an error alert with String(err) fallback when the error has no response.data.detail', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(new Error('network down'));
    mockUseValidateImport.mockReturnValue({ mutateAsync, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    selectFile(input, new File(['x'], 'bad.xlsx'));

    await waitFor(() => expect(screen.getByText('Error: network down')).toBeInTheDocument());
  });

  it('a row with warnings but ok status renders its warning text', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      rows: [warningRow],
      summary: { total_rows: 1, ok: 1, errors: 0, duplicates: 0 },
    });
    mockUseValidateImport.mockReturnValue({ mutateAsync, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    selectFile(input, new File(['x'], 'import.xlsx'));

    await waitFor(() => expect(screen.getByText("TTF (EUR) renseignée mais le produit « EXA3.DE » n'est pas marqué éligible TTF.")).toBeInTheDocument());
  });

  it('shows each fee line in its own currency, and a "Frais lié" row as attached to its parent', async () => {
    const usdSale = {
      ...okRow, row_number: 7, sens: 'Vente',
      resolved: {
        ...okRow.resolved, currency: 'USD', exchange_rate: 0.92, quantity: 5,
        fees: [
          { ticker: 'FRAIS.COURTAGE.USD', amount: 7.95, currency: 'USD' },
          { ticker: 'FRAIS.BOURSE.USD', amount: 0.03, currency: 'USD' },
        ],
      },
    };
    const feeRow = {
      ...okRow, row_number: 8, sens: 'Frais lié',
      resolved: { ...okRow.resolved, ticker: 'FRAIS.COURTAGE.USD', fees: [], linked_to_row: 7 },
    };
    const mutateAsync = vi.fn().mockResolvedValue({
      rows: [usdSale, feeRow],
      summary: { total_rows: 2, ok: 2, errors: 0, duplicates: 0 },
    });
    mockUseValidateImport.mockReturnValue({ mutateAsync, isPending: false });

    const { container } = render(<TransactionImportPage />);
    selectFile(container.querySelector('input[type="file"]') as HTMLInputElement, new File(['x'], 'import.xlsx'));

    await waitFor(() => expect(screen.getByText('FRAIS.COURTAGE.USD 7,95 USD, FRAIS.BOURSE.USD 0,03 USD')).toBeInTheDocument());
    expect(screen.getByText('Frais de la ligne 7')).toBeInTheDocument();

    // The fee row's checkbox follows its parent's and cannot be toggled on its own.
    const parentBox = container.querySelector('#import-include-7') as HTMLInputElement;
    const feeBox = container.querySelector('#import-include-8') as HTMLInputElement;
    expect(feeBox.disabled).toBe(true);
    expect(feeBox.checked).toBe(true);
    fireEvent.click(parentBox);
    await waitFor(() => expect(feeBox.checked).toBe(false));
  });

  it('checkboxes are pre-checked for ok rows, disabled for errors, unchecked for duplicates', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      rows: [okRow, errorRow, dbDuplicateRow],
      summary: { total_rows: 3, ok: 1, errors: 1, duplicates: 1 },
    });
    mockUseValidateImport.mockReturnValue({ mutateAsync, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    selectFile(input, new File(['x'], 'import.xlsx'));
    await waitFor(() => expect(screen.getByText('1 valide(s) / 1 erreur(s) / 1 doublon(s)')).toBeInTheDocument());

    const checkboxes = container.querySelectorAll('input[type="checkbox"]') as NodeListOf<HTMLInputElement>;
    expect(checkboxes).toHaveLength(3);
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[0].disabled).toBe(false);
    expect(checkboxes[1].disabled).toBe(true);
    expect(checkboxes[2].checked).toBe(false);
    expect(checkboxes[2].disabled).toBe(false);

    // Toggle the duplicate row on, then the ok row off — exercises both branches of toggleRow
    fireEvent.click(checkboxes[2]);
    expect(screen.getByText('Importer les lignes sélectionnées (2)')).toBeInTheDocument();
    fireEvent.click(checkboxes[0]);
    expect(screen.getByText('Importer les lignes sélectionnées (1)')).toBeInTheDocument();
  });

  it('commit button is disabled when no rows are included', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      rows: [errorRow],
      summary: { total_rows: 1, ok: 0, errors: 1, duplicates: 0 },
    });
    mockUseValidateImport.mockReturnValue({ mutateAsync, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    selectFile(input, new File(['x'], 'import.xlsx'));
    await waitFor(() => expect(screen.getByText('0 valide(s) / 1 erreur(s) / 0 doublon(s)')).toBeInTheDocument());

    const commitButton = screen.getByText('Importer les lignes sélectionnées (0)') as HTMLButtonElement;
    expect(commitButton.disabled).toBe(true);
  });

  it('confirming import calls commitImport with the file and included row numbers, then shows success', async () => {
    const validateMutate = vi.fn().mockResolvedValue({
      rows: [okRow],
      summary: { total_rows: 1, ok: 1, errors: 0, duplicates: 0 },
    });
    const commitMutate = vi.fn().mockResolvedValue({ status: 'ok', imported_count: 1, created_transaction_ids: [99] });
    mockUseValidateImport.mockReturnValue({ mutateAsync: validateMutate, isPending: false });
    mockUseCommitImport.mockReturnValue({ mutateAsync: commitMutate, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['x'], 'import.xlsx');
    selectFile(input, file);
    await waitFor(() => expect(screen.getByText('1 valide(s) / 0 erreur(s) / 0 doublon(s)')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Importer les lignes sélectionnées (1)'));

    await waitFor(() => expect(commitMutate).toHaveBeenCalledWith({ file, includeRows: [2], rows: [okRow], portfolioId: '1' }));
    await waitFor(() => expect(screen.getByText('1 transaction(s) importée(s) avec succès.')).toBeInTheDocument());

    expect(screen.getByTestId('alert-success')).toHaveTextContent('Import de transactions');
    // The preview table is cleared after a successful commit
    expect(screen.queryByText(/Importer les lignes sélectionnées/)).not.toBeInTheDocument();
    expect(container.querySelector('#import-include-2')).toBeNull();
  });

  it('commits only the rows still included after toggling', async () => {
    const validateMutate = vi.fn().mockResolvedValue({ rows: [okRow, dbDuplicateRow, warningRow] });
    const commitMutate = vi.fn().mockResolvedValue({ status: 'ok', imported_count: 2, created_transaction_ids: [1, 2] });
    mockUseValidateImport.mockReturnValue({ mutateAsync: validateMutate, isPending: false });
    mockUseCommitImport.mockReturnValue({ mutateAsync: commitMutate, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const file = new File(['x'], 'import.xlsx');
    selectFile(container.querySelector('input[type="file"]') as HTMLInputElement, file);
    await screen.findByText('Importer les lignes sélectionnées (2)');

    fireEvent.click(container.querySelector('#import-include-4')!);
    fireEvent.click(container.querySelector('#import-include-6')!);
    fireEvent.click(screen.getByText('Importer les lignes sélectionnées (2)'));

    await waitFor(() => expect(commitMutate).toHaveBeenCalledWith({ file, includeRows: [2, 4], rows: [okRow, dbDuplicateRow, warningRow], portfolioId: '1' }));
  });

  it('shows the confirm button loading and disabled while committing', async () => {
    const validateMutate = vi.fn().mockResolvedValue({
      rows: [okRow],
      summary: { total_rows: 1, ok: 1, errors: 0, duplicates: 0 },
    });
    mockUseValidateImport.mockReturnValue({ mutateAsync: validateMutate, isPending: false });
    mockUseCommitImport.mockReturnValue({ mutateAsync: vi.fn(), isPending: true });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    selectFile(input, new File(['x'], 'import.xlsx'));
    await waitFor(() => expect(screen.getByText('1 valide(s) / 0 erreur(s) / 0 doublon(s)')).toBeInTheDocument());

    const commitButton = screen.getByText('Importer les lignes sélectionnées (1)') as HTMLButtonElement;
    expect(commitButton.disabled).toBe(true);
    expect(commitButton).toHaveAttribute('data-loading', 'true');
  });

  it('shows an error alert when commit fails with a structured API error', async () => {
    const validateMutate = vi.fn().mockResolvedValue({
      rows: [okRow],
      summary: { total_rows: 1, ok: 1, errors: 0, duplicates: 0 },
    });
    const commitMutate = vi.fn().mockRejectedValue({ response: { data: { detail: 'Ligne 2 : broker introuvable.' } } });
    mockUseValidateImport.mockReturnValue({ mutateAsync: validateMutate, isPending: false });
    mockUseCommitImport.mockReturnValue({ mutateAsync: commitMutate, isPending: false });

    const { container } = render(<TransactionImportPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    selectFile(input, new File(['x'], 'import.xlsx'));
    await waitFor(() => expect(screen.getByText('1 valide(s) / 0 erreur(s) / 0 doublon(s)')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Importer les lignes sélectionnées (1)'));

    await waitFor(() => expect(screen.getByText("Échec de l'import : Ligne 2 : broker introuvable.")).toBeInTheDocument());
    expect(screen.queryByTestId('alert-success')).toBeNull();
    // The preview table stays interactive after a failed commit — nothing was persisted
    expect(screen.getByText('Importer les lignes sélectionnées (1)')).toBeInTheDocument();
  });
});
