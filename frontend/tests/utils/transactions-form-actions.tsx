// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Actions on TransactionsPage's add/edit modal, for the TransactionsPage.<concern>.test.tsx
 * files built on tests/utils/transactions-page-mocks.tsx. Every lookup throws when its element
 * is missing, so a test can never skip the step it names.
 */
import { vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { txQueries } from './transactions-page-mocks';

type User = ReturnType<typeof userEvent.setup>;

/** Sets the create/update/delete mutation hooks; returns the create and update mutateAsync mocks. */
export function mockTransactionMutations({
  create = vi.fn().mockResolvedValue({}),
  update = vi.fn().mockResolvedValue({}),
}: { create?: ReturnType<typeof vi.fn>; update?: ReturnType<typeof vi.fn> } = {}) {
  txQueries.useCreateTransaction.mockReturnValue({ mutateAsync: create, isPending: false });
  txQueries.useUpdateTransaction.mockReturnValue({ mutateAsync: update, isPending: false });
  txQueries.useDeleteTransaction.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  return { create, update };
}

/** Opens the "Nouvelle transaction" modal and returns it. */
export async function openAddModal(user: User): Promise<HTMLElement> {
  await user.click(screen.getByRole('button', { name: 'Nouvelle transaction' }));
  return screen.getByRole('dialog');
}

/** Opens the edit modal of the table row `row` (first by default) and returns it. */
export async function openEditModal(user: User, row = 0): Promise<HTMLElement> {
  await user.click(screen.getAllByRole('button', { name: 'edit' })[row]);
  return screen.getByRole('dialog');
}

/** Picks `value` in the modal's select labelled `label` (Type, Compte, Ticker...). */
export async function selectInModal(user: User, modal: HTMLElement, label: string, value: string) {
  await user.selectOptions(within(modal).getByRole('combobox', { name: label }), value);
}

/** The modal's input with id `id` (tx-exchange, tx-quantity, tx-unit-price, tx-depot-montant...). */
export function modalInput(modal: HTMLElement, id: string): HTMLInputElement {
  const input = modal.querySelector<HTMLInputElement>(`#${id}`);
  if (!input) throw new Error(`No #${id} input in the modal`);
  return input;
}

/** Types `value` into the modal's input with id `id`. */
export function changeModalInput(modal: HTMLElement, id: string, value: string) {
  fireEvent.change(modalInput(modal, id), { target: { value } });
}

/** Clicks the modal's submit button ("Ajouter" or "Enregistrer"). */
export async function submitModal(user: User, modal: HTMLElement) {
  await user.click(within(modal).getByRole('button', { name: /^(Ajouter|Enregistrer)$/ }));
}

/** Focuses `input` and returns whether its content got selected. */
export function selectsOnFocus(input: HTMLInputElement): boolean {
  const select = vi.spyOn(input, 'select');
  fireEvent.focus(input);
  return select.mock.calls.length > 0;
}
