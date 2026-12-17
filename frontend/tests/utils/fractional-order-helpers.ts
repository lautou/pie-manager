// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Helpers for the execution rows of a fractional order in TransactionsPage's form
 * (pages/transactions/FractionalExecutions.tsx), as rendered with transactions-page-mocks.
 */
import { fireEvent } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

/** Turns the form's fractional-order switch on or off. */
export const toggleFractionalOrder = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(document.getElementById('tx-fractional')!);

/** The execution rows: the first execution, then each added one. */
export const execRows = () => Array.from(document.querySelectorAll<HTMLElement>('.tx-exec-panel .tx-exec-row'));

/** A row's number inputs: [rate, quantity, unit price] on a non-EUR order, [quantity, unit price] on a EUR one. */
export const execRowInputs = (row: number) =>
  Array.from(execRows()[row].querySelectorAll<HTMLInputElement>('input[type="number"]'));

/** A row's date input. */
export const execRowDate = (row: number) => execRows()[row].querySelector<HTMLInputElement>('input[type="date"]')!;

/** Types into a non-EUR order's row: any of its rate, quantity and unit price. */
export function setExecRow(row: number, values: { rate?: string; quantity?: string; price?: string }) {
  const [rate, quantity, price] = execRowInputs(row);
  if (values.rate !== undefined) fireEvent.change(rate, { target: { value: values.rate } });
  if (values.quantity !== undefined) fireEvent.change(quantity, { target: { value: values.quantity } });
  if (values.price !== undefined) fireEvent.change(price, { target: { value: values.price } });
}
