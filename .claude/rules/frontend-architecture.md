---
paths:
  - "frontend/**"
---

# Frontend architecture: dependency versions, layout, React and React Query patterns

Moved out of the root `CLAUDE.md`. Test tooling lives in `.claude/rules/frontend-test-tooling.md`.

## Dependency versions and the narrow-viewport sidebar

**Keep `@patternfly/react-icons` on the same major as `@patternfly/react-core`/`react-table`
(currently v6) — do not bump it alone.** A version mismatch reintroduces a dual-glyph icon
rendering bug (an old design + a "RH-UI" redesign overlaid, unstyled) that v6 core's own CSS
resolves by default (`.pf-v6-icon-rh-ui { display: none }`) when all three packages match. No
test catches a purely visual regression like this, so this has to stay a manual discipline.
Full v5→v6 migration history: #59.

**`recharts` is on v3** (bumped from v2, issue #3) — the only chart type it's used for is the
Dashboard's Treemap (`pages/dashboard/AllocationCharts.tsx`), since PatternFly-charts/Victory has no Treemap
equivalent. v3's `Treemap` requires an index signature (`[key: string]: unknown`) on custom
data node types to pass extra fields (`pool`, `poolColor`, `pct`) through to the `content`
render prop — add it to any new `TreemapNode`-like interface, or those fields silently come
back `undefined`. Trade-off accepted: v3's internal rewrite onto `@reduxjs/toolkit` adds ~8%
to the production bundle size.

**`@patternfly/react-charts` is on v8** (bumped from v7 for the React 19 migration, issue #110/
#111) — v8 dropped the bare `'@patternfly/react-charts'` entry point entirely (it resolves to
an empty module) in favor of two explicit subpaths, `/victory` (the same Victory-based API as
v7, prop-for-prop identical for every component this app uses) and `/echarts` (a new,
unrelated rewrite this app does not use). Always import from `'@patternfly/react-charts/victory'`
— including in `vi.mock(...)` calls in tests, which must mock that exact subpath, not the bare
package name. Every `victory-*` package (`victory-chart`, `victory-zoom-container`, etc.) is
now an *optional peer* of react-charts instead of a hard dependency, so each one actually used
(directly or via a react-charts component) must be listed explicitly in `package.json` — v7
brought all of them in for free.

**Keep every `victory-*` package on the same version.** Each release pins `victory-core` (and
`victory-vendor`) to its own exact version, so bumping one package alone nests a second copy of
both under it. One-at-a-time Dependabot merges had built up three `victory-core` copies before
they were aligned again on 37.4.1, which also cut about 20 KB of gzipped JS. `dependabot.yml`'s
`victory` group now bumps them together; check `npm ls victory-core` shows a single version
after any manual change.

**`@patternfly/react-charts` v8, `@types/react`, and `@types/react-dom` also required
one real code fix** during that same React 19 bump: `useRef<T>(null)`'s type changed from
`RefObject<T>` to `RefObject<T | null>` (the old type was always inaccurate — a ref is genuinely
`null` before mount). Any prop typed `React.RefObject<HTMLDivElement>` that receives such a ref
(e.g. `IndexChart`'s `chartContainerRef`) must be typed `React.RefObject<HTMLDivElement | null>`
instead.

**`app/PortfolioLayout.tsx`'s `PortfolioLayout` drives the sidebar's narrow-viewport visibility itself
(`app/useNarrowViewport.ts` + a direct inline `style` override on `<PageSidebar>`) — never go back to
PatternFly's own `isManagedSidebar`/`onPageResize` mobile detection for this.** Below PatternFly
v6's `xl` breakpoint (1200px), `.pf-v6-c-page__sidebar` only becomes visible via PatternFly's own
CSS when its `Page`-level `isMobile` context flag is true — a flag computed once via a
`ResizeObserver` near mount, which races the native WebView2 launcher's asynchronous initial
window-bounds call and never self-corrects (the window isn't resized again after launch). This is
a real, unfixable-from-userland race in PatternFly's own detection in this host environment
(issue #118), not something `isManagedSidebar` can paper over.

The fix: track narrowness with a plain `window.innerWidth` check, polled every 500ms for the
component's entire lifetime (cheap — React bails out of re-rendering on an unchanged boolean), not
on any bounded startup window — the launcher's startup delay before its real window bounds settle
isn't bounded (slower under virtualization), and WebView2 isn't guaranteed to fire a real `resize`
DOM event for a programmatic `PutBounds` call the way it does for a user drag-resize, so a
`resize`-listener-only fallback can't be trusted either. Force the sidebar's `transform`/`opacity`
via a direct inline `style` (highest CSS specificity, wins regardless of PatternFly's own class
state). Above 1200px, no override is applied: PatternFly's own `pf-m-collapsed` class, set from
the same `isSidebarOpen` state, collapses the sidebar and gives its column back to the content.
Pass that state to `PageSidebar` at every width: forcing it to `true` above 1200px (as the first
fix did) left the toggle doing nothing on wide windows for months.

Also ruled out before finding the real cause — no commit trail for these, pure dead ends, worth
remembering so a future similar-looking display glitch doesn't re-litigate the environment first:
QXL/SPICE virtual GPU, RDP codec/gfx pipeline, host-compositor stale repaint. The actual signal was
a user's own resolution testing (fails below ~1200px, works above it) pointing at a real CSS
breakpoint.

## Frontend startup resilience

`usePortfolios()` is configured with `retry: 30, retryDelay: 2000` — shows spinner for up
to 60s while backend warms up after container restart. Without this, the portfolio selection
page shows "Erreur lors du chargement" if the backend is still starting when the user opens
the app.

## React pattern to avoid — setState with unmodified new array ref

**Witnessed bug (fixed before the public v1.0.0 squash, so no commit to cite):** infinite re-render loop causing a 16-minute test hang.

**Dangerous pattern:**
```tsx
// filter() ALWAYS returns a new array, even if nothing changes
const handleFresh = (name: string) => {
  setStaleNames(prev => prev.filter(n => n !== name));
};
```

**Correct pattern:**
```tsx
// Return prev unchanged if nothing to do + useCallback for stable reference
const handleFresh = useCallback((name: string) => {
  setStaleNames(prev => {
    const idx = prev.indexOf(name);
    return idx === -1 ? prev : prev.filter(n => n !== name);
  });
}, []);
```

**Rule:** any callback passed as a prop to a child component that uses it in a `useEffect` **must** be wrapped in `useCallback`. Otherwise each parent re-render creates a new callback → child's useEffect re-fires → setState → re-render → infinite loop.

## React Query cache invalidation — scope to every affected screen, not just the triggering page

**Witnessed bug:** assigning/removing a ticker from a pool (`pages/admin/PoolManager.tsx`)
only refetched that page's own pool-products list. Holdings/Dashboard/Rebalancing
(`useHoldings`/`useDashboard`) kept serving React Query's cached pre-assignment result (5-minute
global `staleTime`, `main.tsx`), showing the ticker as "Non assigné" and Offensive+Defensive
pool totals not summing to the expected share of the portfolio — even though the backend always
computed pool membership live and correctly.

**Rule:** any mutation that changes pool/holdings composition must invalidate `['holdings']` and
`['dashboard']` query keys, not just refetch its own page-local list. When a screen looks stale
despite a confirmed-correct backend response, suspect a missing `invalidateQueries` call before
suspecting the data.

**The API layer owns every key and every refresh; pages and hooks never list keys.** Layout of
`frontend/src/api/`:
- `queryKeys.ts` (`qk`) builds every query key. It turns portfolio ids into strings, since a URL
  gives a string and the API a number, and TanStack compares keys strictly.
- `invalidation.ts` holds the lists of screens a change refreshes, among them:
  - `invalidatePortfolioQueries`: any transaction change (a bulk import refreshes each
    portfolio its included rows target);
  - `invalidatePoolDependents`: pools and pool tickers;
  - `invalidateBrokerDependents`: creating a broker, changing its currencies or CTO flag, or
    (un)linking a portfolio, which creates or deletes the account and its wallets;
  - `REFRESH_KEYS`/`invalidateLiveData`: price sync; `invalidatePriceDependents` adds a manual
    price's own history;
  - `invalidateSystemSetting`: a setting plus the data computed from it (`SETTING_DEPENDENTS`:
    the macro settings refresh `MACRO_INDICATOR_KEYS`, `country_perf.top_n` the leaderboard);
  - `invalidateSnapshotDependents` (once a recompute task reports SUCCESS) and `invalidateAll`
    (a restored backup).

  Add a key there, never at a call site.
- One file per domain (`brokers.ts`, `pools.ts`...), re-exported by `queries.ts`. Pages import
  from `queries.ts` and tests mock it. Only `api/` imports `apiClient`.
- Every write is a mutation hook that refreshes what it affects once it succeeds: TanStack's
  `useMutation`, or `useInvalidatingMutation` (`mutation.ts`), which returns a function with the
  API call's own signature so a page keeps its own loading and error state.

Since a mutation hook already refreshes its own list, a page never calls `refetch()` after one.

In tests, `tests/utils/queries-mock.ts`'s `withMutationHooks` turns each mocked mutation hook
into the mocked API function it wraps, so a page test asserts on `createProduct` and the like.
Which keys each mutation refreshes is tested in `api/mutations.test.ts`. An invalidated key must
match a real query key: `['accounts']` and `'positions'` once matched nothing and refreshed
nothing.

