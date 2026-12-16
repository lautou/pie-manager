// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs } from '../../tests/utils/patternfly-mocks';

vi.mock('@patternfly/react-core', () => pfCoreStubs);

const mockFetchEcbRate = vi.fn();
vi.mock('../api/queries', () => ({
  fetchEcbRate: (...args: unknown[]) => mockFetchEcbRate(...args),
}));

import EcbRateButton from './EcbRateButton';

describe('EcbRateButton', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fills the rate on click and says which ECB day it comes from', async () => {
    mockFetchEcbRate.mockResolvedValue({ currency: 'USD', rate: 0.847099, ecb_value: 1.1805, ecb_date: '2026-02-27' });
    const onRate = vi.fn();
    render(<EcbRateButton currency="USD" date="2026-03-01" onRate={onRate} />);
    expect(mockFetchEcbRate).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Taux BCE du jour' }));
    expect(mockFetchEcbRate).toHaveBeenCalledWith('USD', '2026-03-01');
    expect(onRate).toHaveBeenCalledWith(0.847099);
    expect(screen.getByText('Taux de référence BCE du 27/02/2026 : 1 EUR = 1,1805 USD')).toBeInTheDocument();
  });

  it("shows the backend's error and leaves the rate alone", async () => {
    mockFetchEcbRate.mockRejectedValue({ response: { data: { detail: 'The ECB publishes no reference rate for XXX' } } });
    const onRate = vi.fn();
    render(<EcbRateButton currency="XXX" date="2026-03-01" onRate={onRate} />);
    await userEvent.click(screen.getByRole('button', { name: 'Taux BCE du jour' }));
    expect(onRate).not.toHaveBeenCalled();
    expect(screen.getByText('The ECB publishes no reference rate for XXX')).toBeInTheDocument();
  });

  it('is disabled without a date', () => {
    render(<EcbRateButton currency="USD" date="" onRate={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Taux BCE du jour' })).toBeDisabled();
  });
});
