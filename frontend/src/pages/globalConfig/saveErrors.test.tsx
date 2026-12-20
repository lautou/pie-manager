// SPDX-License-Identifier: AGPL-3.0-or-later
/** A failed save on the TTF rate card or a product's TTF-eligible checkbox shows an error. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs, pfTableStubs, pfIconStubs } from '../../../tests/utils/patternfly-mocks';

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@patternfly/react-core', () => ({ ...pfCoreStubs, ...pfTableStubs }));
vi.mock('@patternfly/react-icons', () => pfIconStubs);

vi.mock('../../api/queries', async (importOriginal) =>
  (await import('../../../tests/utils/queries-mock')).createGlobalConfigQueriesMock(await importOriginal()));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const queriesMock = vi.mocked(await import('../../api/queries')) as any;

import TtfRateCard from './TtfRateCard';
import ProductManager from './ProductManager';

const apiError = (message: string) => ({ response: { data: { detail: message } } });

beforeEach(() => {
  vi.clearAllMocks();
  queriesMock.useSystemSetting.mockReturnValue({ data: { value: '0.004' }, isError: false });
  queriesMock.useProducts.mockReturnValue({
    data: [{ ticker: 'ABC.PA', name: 'Example SA', category: 'Actif', instrument_type: 'Action', currency: 'EUR', is_ttf_eligible: false }],
    refetch: vi.fn(),
  });
});

describe('TtfRateCard', () => {
  it('shows the API error and no confirmation when the save fails', async () => {
    queriesMock.useSetSystemSetting.mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue(apiError('Setting rejected')), isPending: false,
    });
    const user = userEvent.setup({ delay: null });
    render(<TtfRateCard />);
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Setting rejected')).toBeInTheDocument();
    expect(screen.queryByText('✓ Enregistrer')).not.toBeInTheDocument();
  });

  it.each([['an empty field', ''], ['a negative rate', '-1']])('refuses %s without saving it', async (_case, typed) => {
    const mutateAsync = vi.fn();
    queriesMock.useSetSystemSetting.mockReturnValue({ mutateAsync, isPending: false });
    const user = userEvent.setup({ delay: null });
    render(<TtfRateCard />);
    const input = screen.getByRole('spinbutton');
    await user.clear(input);
    if (typed) await user.type(input, typed);
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Saisissez un taux positif ou nul.')).toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.queryByText('✓ Enregistrer')).not.toBeInTheDocument();
  });

  it('saves a valid rate as a fraction', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({});
    queriesMock.useSetSystemSetting.mockReturnValue({ mutateAsync, isPending: false });
    const user = userEvent.setup({ delay: null });
    render(<TtfRateCard />);
    const input = screen.getByRole('spinbutton');
    await user.clear(input);
    await user.type(input, '0.3');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(mutateAsync).toHaveBeenCalledWith({ key: 'ttf_rate', value: '0.003' });
  });

  it('clears a previous error once a save succeeds', async () => {
    const mutateAsync = vi.fn().mockRejectedValueOnce(apiError('Setting rejected')).mockResolvedValueOnce({});
    queriesMock.useSetSystemSetting.mockReturnValue({ mutateAsync, isPending: false });
    const user = userEvent.setup({ delay: null });
    render(<TtfRateCard />);
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Setting rejected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('✓ Enregistrer')).toBeInTheDocument();
    expect(screen.queryByText('Setting rejected')).not.toBeInTheDocument();
    expect(mutateAsync).toHaveBeenCalledTimes(2);
  });
});

describe('ProductManager TTF-eligible checkbox', () => {
  it('shows the API error when the update fails', async () => {
    const { updateProduct } = await import('../../api/queries');
    vi.mocked(updateProduct).mockRejectedValueOnce(apiError('Product update rejected'));
    const user = userEvent.setup({ delay: null });
    render(<ProductManager />);
    await user.click(screen.getByRole('checkbox', { name: /ABC\.PA/ }));
    expect(updateProduct).toHaveBeenCalledWith('ABC.PA', { is_ttf_eligible: true });
    expect(await screen.findByText('Product update rejected')).toBeInTheDocument();
  });
});
