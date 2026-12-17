// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { pfCoreStubs } from '../../../tests/utils/patternfly-mocks';
import { makeProduct } from '../../../tests/utils/factories';

vi.mock('@patternfly/react-core', () => ({ ...pfCoreStubs }));

const mockUsePrices = vi.fn();
vi.mock('../../api/queries', () => ({
  usePrices: (...args: unknown[]) => mockUsePrices(...args),
}));

import StalePriceWarning from './StalePriceWarning';

describe('StalePriceWarning', () => {
  it('lists a stale name once even when it is reported again', () => {
    // No price at all is stale.
    mockUsePrices.mockReturnValue({ data: [] });
    const product = makeProduct({ ticker: 'OR.PHYSIQUE', name: 'Gold bar', category: 'Actif' });
    const { rerender } = render(<StalePriceWarning manuelProducts={[product]} />);
    expect(screen.getByText(/Prix Manuel obsolète .* : Gold bar$/)).toBeInTheDocument();

    // A refetch hands back a new (still stale) array: the check reports the same name again.
    mockUsePrices.mockReturnValue({ data: [] });
    rerender(<StalePriceWarning manuelProducts={[product]} />);
    expect(screen.getByText(/Prix Manuel obsolète .* : Gold bar$/)).toBeInTheDocument();
  });
});
