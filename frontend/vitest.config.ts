// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from 'vitest/config'

// The only Vitest config: when vitest.config.ts exists, Vitest ignores vite.config.ts
// entirely, so every test setting lives here. `globals: true` also lets
// @testing-library/react unmount and clear the DOM after each test on its own.
export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/utils/vitest-setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts', 'src/main.tsx'],
      all: true,
      reporter: ['text', 'lcov'],
      thresholds: {
        // Unreachable branches are suppressed with targeted v8 ignore directives
        // (/* v8 ignore next -- @preserve */) so all four metrics reach exactly 100%.
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
})
