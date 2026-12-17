// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared pieces for tests that mock the API layer's axios client ('./client' from src/api/).
import { vi } from 'vitest';

/**
 * The mocked './client' module: every HTTP verb the API layer uses is a vi.fn. `vi.mock` is
 * hoisted per file, so each test file keeps its own call and loads this factory lazily:
 * `vi.mock('./client', async () => (await import('../../tests/utils/api-client-mock')).apiClientMock());`
 */
export function apiClientMock() {
  return {
    default: {
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    },
  };
}
