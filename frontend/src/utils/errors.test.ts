// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { AxiosError } from 'axios';
import { extractApiErrorMessage } from './errors';

function axiosError(detail?: unknown): AxiosError {
  const err = new AxiosError('Request failed with status code 400');
  if (detail !== undefined) err.response = { data: { detail } } as AxiosError['response'];
  return err;
}

describe('extractApiErrorMessage', () => {
  it('returns the FastAPI detail of an Axios error, not its generic message', () => {
    expect(extractApiErrorMessage(axiosError('No EUR wallet'), 'fallback')).toBe('No EUR wallet');
  });

  it('joins the messages of a request-validation detail list', () => {
    const detail = [{ msg: 'field required' }, { msg: 'not a number' }, { loc: ['x'] }];
    expect(extractApiErrorMessage(axiosError(detail), 'fallback')).toBe('field required ; not a number');
  });

  it.each([
    ['an Axios error with no detail', axiosError()],
    ['an Axios error with an empty detail', axiosError('')],
    ['an Axios error with a detail list holding no message', axiosError([{ loc: ['x'] }])],
    ['a non-Error rejection', 'network down'],
    ['a plain Error', new Error('Request failed with status code 400')],
    ['undefined', undefined],
  ])('falls back for %s', (_label, err) => {
    expect(extractApiErrorMessage(err, 'fallback')).toBe('fallback');
  });
});
