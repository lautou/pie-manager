// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, afterEach } from 'vitest';
import { AxiosError } from 'axios';
import i18n from '../i18n';
import { extractApiErrorMessage } from './errors';

function axiosError(detail?: unknown): AxiosError {
  const err = new AxiosError('Request failed with status code 400');
  if (detail !== undefined) err.response = { data: { detail } } as AxiosError['response'];
  return err;
}

const walletDetail = {
  code: 'cash.no_wallet',
  message: 'Degiro holds no USD cash: add USD to its currencies first',
  params: { broker: 'Degiro', currency: 'USD' },
};

describe('extractApiErrorMessage', () => {
  afterEach(async () => {
    await i18n.changeLanguage('fr');
  });

  it.each([
    ['fr', 'Degiro ne détient pas de liquidités en USD : ajoutez d\'abord USD à ses devises'],
    ['en', 'Degiro holds no USD cash: add USD to its currencies first'],
  ])('translates a coded detail in %s with its params', async (lang, expected) => {
    await i18n.changeLanguage(lang);
    expect(extractApiErrorMessage(axiosError(walletDetail), 'fallback')).toBe(expected);
  });

  it('falls back to the English message of an unknown code', () => {
    const detail = { code: 'nowhere.unknown_code', message: 'Something broke', params: {} };
    expect(extractApiErrorMessage(axiosError(detail), 'fallback')).toBe('Something broke');
  });

  it('translates a coded detail without params', () => {
    expect(extractApiErrorMessage(axiosError({ code: 'pool.not_found', message: 'Pool not found' }), 'fallback'))
      .toBe('Pool introuvable');
  });

  it.each([
    ['fr', 'Ligne 4 : Date manquante. ; La quantité doit être un nombre strictement positif.'],
    ['es', 'Fila 4: Falta la fecha. ; La cantidad debe ser un número mayor que cero.'],
  ])('translates each coded error a rejected import row carries, in %s', async (lang, expected) => {
    await i18n.changeLanguage(lang);
    const detail = {
      code: 'import.row_invalid', message: 'Row 4: Missing date.; Quantity must be a number above zero.',
      params: {
        row: 4,
        errors: [
          { code: 'import.missing_date', message: 'Missing date.', params: {} },
          { code: 'import.quantity_not_positive', message: 'Quantity must be a number above zero.', params: {} },
        ],
      },
    };
    expect(extractApiErrorMessage(axiosError(detail), 'fallback')).toBe(expected);
  });

  it('leaves a list param that is not made of coded details as it is', () => {
    const detail = { code: 'nowhere.unknown_code', message: 'Rows 2, 3', params: { rows: [2, 3] } };
    expect(extractApiErrorMessage(axiosError(detail), 'fallback')).toBe('Rows 2, 3');
  });

  it('returns a plain string detail as is', () => {
    expect(extractApiErrorMessage(axiosError('No EUR wallet'), 'fallback')).toBe('No EUR wallet');
  });

  it('translates the 422 items whose type is a known code and keeps the others\' message', () => {
    const detail = [
      { type: 'broker.invalid_currency', msg: "'EU' is not a 3-letter currency code", ctx: { value: 'EU' } },
      { type: 'missing', msg: 'Field required' },
      { msg: 'not a number' },
      { loc: ['x'] },
    ];
    expect(extractApiErrorMessage(axiosError(detail), 'fallback'))
      .toBe("« EU » n'est pas un code devise à 3 lettres ; Field required ; not a number");
  });

  it('translates a known 422 type that carries no ctx', () => {
    const detail = [{ type: 'broker.currency_required', msg: 'currency cannot be null' }];
    expect(extractApiErrorMessage(axiosError(detail), 'fallback')).toBe('La devise ne peut pas être vide');
  });

  it.each([
    ['an Axios error with no detail', axiosError()],
    ['an Axios error with an empty detail', axiosError('')],
    ['an Axios error with a detail list holding no message', axiosError([{ loc: ['x'] }])],
    ['an object detail that is not coded', axiosError({ reason: 'x' })],
    ['a null detail', axiosError(null)],
    ['a non-Error rejection', 'network down'],
    ['a plain Error', new Error('Request failed with status code 400')],
    ['undefined', undefined],
  ])('falls back for %s', (_label, err) => {
    expect(extractApiErrorMessage(err, 'fallback')).toBe('fallback');
  });
});
