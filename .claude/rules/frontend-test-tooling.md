---
paths:
  - "frontend/**/*.test.ts"
  - "frontend/**/*.test.tsx"
  - "frontend/vite.config.*"
  - "frontend/vitest.config.*"
  - "frontend/tests/**"
  - "frontend/package.json"
---

### Vitest configuration: `vitest.config.ts` only

When `frontend/vitest.config.ts` exists, Vitest ignores `vite.config.ts` entirely, so every test
setting (environment, `globals`, `setupFiles`, coverage and its thresholds) lives in
`vitest.config.ts`; never add a `test:` block to `vite.config.ts`. Thresholds: 100% on all four
metrics. `tests/utils/vitest-setup.ts` (`setupFiles`) runs before every test file;
`globals: true` lets `@testing-library/react` clean up after each test on its own.

### Frontend coverage — known limitations and solutions

**`/* istanbul ignore next */` is ignored by v8:**
esbuild strips comments before v8 instruments. Use instead:
```
/* v8 ignore next -- @preserve */
```
The `-- @preserve` forces esbuild to treat the comment as a "legal comment".
Source: [Vitest PR #2496](https://github.com/vitest-dev/vitest/pull/2496)

**Before blaming a coverage gap on a tool bug, check the raw `coverage/coverage-final.json`
branch counts.** A gap that is in the JSON too is a real missing test, not a reporting artifact
(a branch threshold was once lowered to 94% for a "known bug" that was just an untested `??`).

**A leftover `mockRejectedValueOnce`/`mockResolvedValueOnce` silently corrupts a
later, unrelated test (looks like a v8 coverage artifact, but isn't one):**
`vi.clearAllMocks()` in `beforeEach` clears call history (`mock.calls`, `mock.results`) but does
**not** drain a queued one-time implementation set via `mockResolvedValueOnce`/
`mockRejectedValueOnce` — only `mockReset()`/`resetAllMocks()` does that. If a test queues a
one-time mock for a call that (after a refactor) its own code path no longer makes, that queued
value stays put and silently attaches to the **next** test that makes a real call to the same
mocked function — even in a different `describe` block. Because many tests in this codebase use
weak assertions (`expect(screen.getByText('Administration système')).toBeTruthy()` — true
regardless of what the code actually did), the corrupted test still passes, but the code path it
was meant to exercise (e.g. a `setTimeout` callback gated behind a successful API call) never
runs, so its lines/branches silently drop out of coverage with no failing test to point at why.

**Symptom:** a block of code shows uncovered in a full-file/full-suite run but covered when the
one relevant test is run alone via `-t` — this looks exactly like a v8/vitest coverage-merging
artifact, but is not.

**How to diagnose:** add temporary `console.log` at the entry of the suspect function and its
catch block, run with `--reporter=verbose`, and read the interleaved stdout across the *whole*
file (not just the target test) — the log reveals the real, unexpected value being caught (e.g.
an error message from a completely different, earlier test) instead of the expected one.

**Fix:** every test that queues a `mockResolvedValueOnce`/`mockRejectedValueOnce` must actually
drive the code path to consume it within that same test, and assert on the resulting behaviour —
not just `toBeTruthy()` on unrelated static text. When a refactor changes how a flow is triggered
(e.g. a click now opens a confirmation modal instead of calling the API immediately), update
every test that relied on the old immediate call. A leftover queued mock from a stale test is
caught by neither TypeScript, ESLint, nor a passing test suite — only by noticing the coverage gap.

**Rule — `vi.mock` must be at the top level of the test file:**
Vitest hoists `vi.mock` to the top of the module. A `vi.mock` nested inside `it()` or `describe()`
produces a warning — will become an error in a future version.
To change a mock value within a test: use `mockReturnValue` in `beforeEach`.

**Position-based selectors (`getAllByText(...)[.length - 1]`, `.slice(-3)`,
`inputs[0]`) silently break when new, unrelated content is added elsewhere on the same page:**
`GlobalConfigPage.tsx` hosts several independent managers (TTF rate, `CommissionManager`,
`ProductManager`, `RegionManager`) stacked as sibling `Card`s. Several pre-existing tests
targeted "the button/input I care about" by position — `saveBtns[saveBtns.length - 1]` (assumed
last "Enregistrer" on the page = the one just opened), `numberInputs.slice(-3)` (assumed the
last 3 number inputs = the FX panel's three fields). Adding the "Indicateurs macro" card (with
its own always-rendered `SettingField` "Enregistrer" buttons and a numeric "Durée MM" input)
*after* those cards in the JSX shifted what counted as "last" — the tests kept passing (or, for
ones with weak assertions like `toBeTruthy()` on static text, silently stopped exercising their
intended code path at all, dropping real coverage with no failing test to point at why: the
same failure shape as the leftover-mock problem above).

**Rule:** never select an element by absolute position/count when the page can grow unrelated
siblings later. Scope with `within(container)` on the specific panel/modal being tested (most
robust — a sibling section's new buttons are structurally excluded), or an exact-text match on
the one you mean (`{ name: 'Ticker' }` instead of `{ name: /ticker/i }`, if another field's
label happens to contain the same substring — as happened here with "Ticker Pétrole"/"Ticker
Or"). When adding a new always-rendered element to a page that already has similarly-labeled
siblings, grep the test file for `getAllBy*`/`.slice(-N)`/`[N]`/`/regex/i` patterns that could
now match your new element, don't assume "my new tests pass" is sufficient.

**A `v8 ignore next` comment placed *mid-expression* isn't reliably attached by Oxc's
comment-to-AST mapping** (issue #48): between a destructuring `=` and its multi-line RHS call, or
inline before a JSX `{`-opened expression continuing on the next line. **Fix: make the comment
the immediate leading line of the property/expression that holds the branch**, not of an outer
wrapper several tokens away: e.g. in `useColumnSort(data, byValue((a, col) => ...), 'x')`, put
it directly above the arrow passed to `byValue`, not above the `useColumnSort(...)` call. A gap
that disappears when the surrounding multi-line expression is removed points to placement first,
before a new upstream regression.

**Test utility structure:**
Helpers live in `frontend/tests/utils/` (outside `src/`) to avoid polluting metrics.
Imports from tests: `'../../tests/utils/patternfly-mocks'` etc.

### React Query in tests
Always configure `makeWrapper()` with:
```ts
gcTime: 0, staleTime: Infinity, retry: false,
refetchOnWindowFocus: false, refetchOnMount: false, refetchOnReconnect: false
```
See `frontend/tests/utils/react-query-wrapper.tsx`.

## Frontend test performance

A 16-minute hang after the tests finished came from an infinite re-render loop in a component,
not from Vitest: see `.claude/rules/frontend-architecture.md`'s "React pattern to avoid". Don't
put `vi.useFakeTimers()` in the `DashboardPage*.test.tsx` files: it breaks their `userEvent`
calls, which need real timers.

### Expected noise: `Error: <message>` lines from the App.test.tsx ErrorBoundary tests
jsdom reports an error thrown inside a React component through its own internal event-dispatch
"virtual console", a separate channel from `console.error`, so it prints even though those tests
mock `console.error` to suppress React's own dev-mode logging. Not a real failure: the suite
still exits 0 with every test green (`--reporter=verbose` points at `App.test.tsx`'s mocked
`RebalancingPage` throw).

### Expected noise: `act(...)` warnings across many page test files
`Warning: An update to <Component> inside a test was not wrapped in act(...)` appears in
several page test files — an async state update (React Query background refetch, a `useEffect`
timer) lands slightly outside React Testing Library's tracked `act()` boundary. Not a sign of
incorrect component behavior by itself, and the suite still passes with 100% coverage regardless.
Given the number of files involved and the varied async causes, this is deliberately left as
documented noise rather than chased down file-by-file for a purely cosmetic fix (see #8) — unlike
the `validateDOMNesting` warning that used to accompany it (fixed at the source: `patternfly-mocks.tsx`'s
`Thead`/`Tbody` mocks were bare passthrough fragments, so `<Tr>` landed directly under `<table>`
with no wrapping element — now real `<thead>`/`<tbody>` elements), there's no single shared root
cause here to fix.

**A second, distinct variant — `SettingField.test.tsx`'s "save flow > saves the edited value and
shows a transient confirmation"**: `The current testing environment is not configured to support
act(...)` (not the "update... was not wrapped in act" wording above — a different React warning,
about `IS_REACT_ACT_ENVIRONMENT` rather than a missed `act()` boundary). Root cause: that
`describe` block's `beforeEach` uses `vi.useFakeTimers({ shouldAdvanceTime: true })`, which lets
Vitest's fake clock auto-tick in the background against real wall-clock time (needed so
`userEvent.setup({ advanceTimers: vi.advanceTimersByTime })`'s own internal waits resolve during
`user.clear`/`user.type`/`user.click`) — `SettingField.tsx`'s "saved" flag (`useFlashFlag`, a
2000 ms timer) can turn off via that background auto-tick at a moment outside any `act()`
scope, racing the test's own explicit `await act(async () => { vi.advanceTimersByTime(2000); })`.
Not a regression from a package version. **Do not "fix" this
by dropping `shouldAdvanceTime: true`**: tried live, it fixes the warning but breaks both tests in
the block with a 5000ms timeout (`userEvent`'s internal waits stop resolving without it). Left as
documented noise for the same reason as the general case above — the real fix would need rewriting
how this test drives fake timers around `userEvent`, not a one-line tweak.

### i18n initialization in tests
`patternfly-mocks.tsx` imports `../../src/i18n` to ensure `initReactI18next` runs in each
test file's module context — required for `useTranslation()` to work without a provider.
Components that don't import patternfly-mocks must import `../../src/i18n` (or `./i18n`)
directly (e.g. `SyncBadge.test.tsx`, `RefreshBanner.test.tsx`).

### `@testing-library/jest-dom`: imported once, in the setup file
`tests/utils/vitest-setup.ts` imports `@testing-library/jest-dom/vitest`, the subpath that
augments Vitest's `expect` (types included, since `tsconfig.json` includes `tests/`). Don't import
it again in a test file. The bare `@testing-library/jest-dom` entry point doesn't augment
Vitest 5's `expect`: every matcher then fails with `Error: Invalid Chai property: ...`.
