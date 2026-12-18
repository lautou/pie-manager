# SPDX-License-Identifier: AGPL-3.0-or-later
"""
Rebalancing calculator.

Logic:
  - "Injection seule": inject proportionally to individual pool shortfalls vs
    total_AFTER. No per-strategy budget constraint — the Offensive/Defensive
    ratio emerges naturally from each pool's target allocation.
  - "Hybride": injection first, then sell overweight pools if needed.
  Both place the whole apport (liquidity + injection): their amounts always add up to it.
  - "Full rebalance": buy/sell within current total to hit targets exactly. No apport: the
    sells finance the buys, to the cent.

The tolerance (rebalancing.tolerance_ok_pct) is a global trigger for Hybride and Rééquilibrage
complet: when at least one pool is off target by the tolerance or more, every pool goes back to
its target, small gaps included; otherwise there is no sell at all (a user decision).
"""

from dataclasses import dataclass
from sqlalchemy.ext.asyncio import AsyncSession
from app.services.price_service import r2
from app.models.system_setting import SystemSetting

TOLERANCE_OK_SETTING_KEY = "rebalancing.tolerance_ok_pct"
DEFAULT_TOLERANCE_OK_PCT = 1.0


async def get_tolerance_ok_pct(db: AsyncSession) -> float:
    """Reads rebalancing.tolerance_ok_pct from SystemSetting, falling back to
    DEFAULT_TOLERANCE_OK_PCT when unset or unparsable — matches the frontend's own
    default (RebalancingPage.tsx's DEFAULT_TOLERANCE_OK_PCT) for a fresh install with
    no SystemSetting row yet."""
    setting = await db.get(SystemSetting, TOLERANCE_OK_SETTING_KEY)
    if setting is None:
        return DEFAULT_TOLERANCE_OK_PCT
    try:
        return float(setting.value)
    except (TypeError, ValueError):
        return DEFAULT_TOLERANCE_OK_PCT


@dataclass
class PoolRebalanceInput:
    id: int
    name: str
    strategy: str       # "Offensive" | "Defensive"
    target_pct: float   # 0.25 = 25%
    current_value: float


@dataclass
class PoolRebalanceResult:
    id: int
    name: str
    strategy: str
    target_pct: float
    current_value: float
    current_pct: float
    target_value_after: float
    injection_amount: float   # how much new capital goes here (injection seule)
    rebalance_amount: float   # buy/sell without new capital (negative = sell)
    hybrid_amount: float      # combination of both
    # Fee estimates (0.0 when no commission configured)
    injection_fee: float = 0.0
    rebalance_fee: float = 0.0
    hybrid_fee: float = 0.0
    # Net amounts after fee deduction (preserving sign)
    injection_net: float = 0.0
    rebalance_net: float = 0.0
    hybrid_net: float = 0.0


def _compute_fee(amount: float, commission_pct: float, commission_min: float) -> float:
    """Return estimated fee for a trade of the given amount (0 if amount is 0)."""
    if amount == 0.0:
        return 0.0
    return r2(max(commission_min, abs(amount) * commission_pct / 100))


def find_untargeted_pools_with_value(pools: list[PoolRebalanceInput]) -> list[PoolRebalanceInput]:
    """
    Pools with (near-)zero target_pct that still hold real value (e.g. a
    "Legacy" pool no longer part of the active strategy). Any such pool
    holding more than a cent structurally guarantees compute_injection_total_needed
    returns None: since it can never receive or give up money via injection alone,
    it permanently occupies a share of total_after that the other pools (whose
    targets already sum to 100%) can never fully absorb, no matter how much is
    injected. Used to explain *why* full injection-only convergence is impossible.
    """
    return [p for p in pools if p.target_pct < 0.0001 and p.current_value > 0.01]


def compute_injection_total_needed(pools: list[PoolRebalanceInput]) -> float | None:
    """
    Minimum total capital (liquidity + external injection) needed so every pool
    reaches at least its target_pct, injecting only into pools currently
    underweight vs total_current — no selling, matching "injection seule".

    Growing the total pulls up every pool's euro target (target_pct * total_after),
    which can push an already near-target pool below its own target even though it
    never received a cent. Solved by fixed-point iteration: start from the pools
    underweight vs total_current, solve the closed-form total for that set, then
    check whether any pool outside the set now falls under its target at the
    resulting total_after; if so, add it and resolve. The underweight set only
    grows, so this converges in at most len(pools) rounds.

    Returns None when even an unlimited injection can't satisfy every pool (the
    underweight set's combined target_pct reaches 100%) — selling is required,
    see the Hybride/Rééquilibrage complet modes instead.
    """
    total_current = sum(p.current_value for p in pools)
    underweight_ids = {p.id for p in pools if _gap(p, total_current) > 0.01}

    total_needed = 0.0
    for _ in range(len(pools)):
        target_pct_uw = sum(p.target_pct for p in pools if p.id in underweight_ids)
        if target_pct_uw >= 0.9999:
            return None

        shortfall_uw = sum(_gap(p, total_current) for p in pools if p.id in underweight_ids)
        total_needed = shortfall_uw / (1 - target_pct_uw)
        total_after = total_current + total_needed

        newly_underweight = {
            p.id for p in pools
            if p.id not in underweight_ids and _gap(p, total_after) > 0.01
        }
        if not newly_underweight:
            break
        underweight_ids |= newly_underweight

    return r2(total_needed)


def _net(amount: float, fee: float) -> float:
    """Net = amount minus fee, preserving sign (buy: amount - fee; sell: amount + fee)."""
    if amount == 0.0:
        return 0.0
    return r2(amount - fee if amount > 0 else amount + fee)


def _distribute(amount: float, weights: dict[int, float]) -> dict[int, float]:
    """Splits `amount` across the pools in proportion to their (non-negative) weights.
    All zeros when no pool has a positive weight."""
    total_weight = sum(weights.values())
    if total_weight <= 0:
        return {pid: 0.0 for pid in weights}
    return {pid: amount * w / total_weight for pid, w in weights.items()}


def _gap(p: PoolRebalanceInput, total: float) -> float:
    """Euros the pool is below its target in a portfolio of `total` (negative when above)."""
    return total * p.target_pct - p.current_value


def _beyond_tolerance(gap: float, tolerance: float) -> float:
    """The gap itself, or 0 when it is within the tolerance (no cosmetic trade)."""
    return gap if abs(gap) >= tolerance else 0.0


def _shortfalls(pools: list[PoolRebalanceInput], total_after: float) -> dict[int, float]:
    """How far below its target each pool is in the post-apport portfolio (0 when at or above)."""
    return {p.id: max(0.0, _gap(p, total_after)) for p in pools}


def _apport_weights(pools: list[PoolRebalanceInput], total_after: float) -> dict[int, float]:
    """Where apport money goes when no pool is off target by more than the tolerance: the
    pools' raw shortfalls, or their target weights when no pool is below its target at all
    (possible only when the targets don't sum to 100%)."""
    shortfalls = _shortfalls(pools, total_after)
    if sum(shortfalls.values()) > 0:
        return shortfalls
    return {p.id: max(0.0, p.target_pct) for p in pools}


def _injection_amounts(
    pools: list[PoolRebalanceInput], total_apport: float, total_after: float, tolerance_after: float,
) -> dict[int, float]:
    """Injection seule: the whole apport, split in proportion to each pool's shortfall vs
    total_after. Pools within tolerance of their target are left out, unless every pool is,
    in which case the apport still lands somewhere (_apport_weights): the user asked for all
    of it to be placed, never for part of it to stay as unexplained cash."""
    shortfalls = {p.id: max(0.0, _beyond_tolerance(_gap(p, total_after), tolerance_after)) for p in pools}
    if sum(shortfalls.values()) <= 0:
        shortfalls = _apport_weights(pools, total_after)
    return _distribute(total_apport, shortfalls)


def _round_to_total(amounts: dict[int, float], total: float) -> dict[int, float]:
    """Rounds each amount to the cent and puts the rounding remainder on the largest one, so the
    rounded amounts still add up to the rounded total."""
    rounded = {pid: float(r2(a)) for pid, a in amounts.items()}
    remainder = float(r2(total)) - sum(rounded.values())
    nonzero = [pid for pid, a in rounded.items() if a != 0.0]
    if nonzero and abs(remainder) >= 0.005:
        largest = max(nonzero, key=lambda pid: abs(amounts[pid]))
        rounded[largest] = float(r2(rounded[largest] + remainder))
    return rounded


def _pool_result(
    p: PoolRebalanceInput,
    mon_apport: float,
    rebalance: float,
    hybrid: float,
    total_current: float,
    total_after: float,
    commission_pct: float,
    commission_min: float,
) -> PoolRebalanceResult:
    """Rounds one pool's three mode amounts and adds their fees and net amounts."""
    current_pct = (p.current_value / total_current * 100) if total_current > 0 else 0.0
    target_value_after = total_after * p.target_pct

    inj_rounded = r2(mon_apport)
    reb_rounded = r2(rebalance)
    hyb_rounded = r2(hybrid)

    inj_fee = _compute_fee(float(inj_rounded), commission_pct, commission_min)
    reb_fee = _compute_fee(float(reb_rounded), commission_pct, commission_min)
    hyb_fee = _compute_fee(float(hyb_rounded), commission_pct, commission_min)

    return PoolRebalanceResult(
        id=p.id,
        name=p.name,
        strategy=p.strategy,
        target_pct=p.target_pct,
        current_value=r2(p.current_value),
        current_pct=round(current_pct, 2),
        target_value_after=r2(target_value_after),
        injection_amount=inj_rounded,
        rebalance_amount=reb_rounded,
        hybrid_amount=hyb_rounded,
        injection_fee=inj_fee,
        rebalance_fee=reb_fee,
        hybrid_fee=hyb_fee,
        injection_net=_net(float(inj_rounded), float(inj_fee)),
        rebalance_net=_net(float(reb_rounded), float(reb_fee)),
        hybrid_net=_net(float(hyb_rounded), float(hyb_fee)),
    )


def _needs_rebalancing(pools: list[PoolRebalanceInput], total: float, tolerance: float) -> bool:
    """The tolerance as a global trigger: rebalancing is worth it as soon as one pool is off its
    target by the tolerance or more, in a portfolio of `total`."""
    return any(abs(_gap(p, total)) >= tolerance for p in pools)


def _full_rebalance(pools: list[PoolRebalanceInput], total: float, apport: float) -> dict[int, float]:
    """Every pool exactly at its target in a portfolio of `total` (negative = sell). Buys minus
    sells equal `apport`: 0 for Rééquilibrage complet, so the sells finance the buys. Targets
    summing to less than 100% would leave money over; it follows the target weights."""
    amounts = {p.id: _gap(p, total) for p in pools}
    residual = apport - sum(amounts.values())
    for pid, extra in _distribute(residual, {p.id: max(0.0, p.target_pct) for p in pools}).items():
        amounts[pid] += extra
    return amounts


def _rebalance_amounts(
    pools: list[PoolRebalanceInput], total_current: float, tolerance_current: float,
) -> dict[int, float]:
    """Rééquilibrage complet: every pool back to its target within the current total, the sells
    financing the buys; nothing at all while no pool is off target by the tolerance."""
    if not _needs_rebalancing(pools, total_current, tolerance_current):
        return {p.id: 0.0 for p in pools}
    return _full_rebalance(pools, total_current, 0.0)


def _hybrid_amounts(
    pools: list[PoolRebalanceInput], total_apport: float, total_after: float, tolerance_after: float,
) -> dict[int, float]:
    """Hybride: every pool back to its target in the post-apport portfolio (overweight pools sell
    less as the apport grows) once one pool is off target by the tolerance. Otherwise no sell:
    the apport goes to the pools below their target, by shortfall. Either way the amounts add
    up to the apport."""
    if _needs_rebalancing(pools, total_after, tolerance_after):
        return _full_rebalance(pools, total_after, total_apport)
    return _distribute(total_apport, _apport_weights(pools, total_after))


def compute_rebalancing(
    pools: list[PoolRebalanceInput],
    liquidity_available: float,  # every cash wallet, in EUR at today's rate
    external_injection: float,   # additional cash to inject (user input)
    commission_pct: float = 0.0,  # broker commission percentage (e.g. 0.1 = 0.1%)
    commission_min: float = 0.0,  # minimum fee per trade in EUR
    tolerance_ok_pct: float = 0.0,  # gap (in % points of the relevant total) below which no trade is proposed
) -> list[PoolRebalanceResult]:
    total_apport = liquidity_available + external_injection
    total_current = sum(p.current_value for p in pools)
    total_after = total_current + total_apport

    if total_after <= 0:
        return []

    # tolerance_ok_pct, as a euro amount of the total each mode targets: a gap below it is
    # "on target" (Injection seule leaves that pool out; Hybride and Rééquilibrage complet
    # trade nothing while every pool is on target). Gated on the mode's OWN total (total_after for injection/hybride, total_current
    # for the no-injection full rebalance), never on the gap vs today's state alone: a lone
    # pool with target_pct=1.0 is always exactly 100% of total_current by construction, so
    # gating on that would wrongly suppress its injection even when it's genuinely far below
    # its post-injection euro target.
    tolerance_after = tolerance_ok_pct / 100 * total_after
    tolerance_current = tolerance_ok_pct / 100 * total_current

    injection_amounts = _round_to_total(
        _injection_amounts(pools, total_apport, total_after, tolerance_after), total_apport)
    hybrid_amounts = _round_to_total(
        _hybrid_amounts(pools, total_apport, total_after, tolerance_after), total_apport)
    rebalance_amounts = _round_to_total(
        _rebalance_amounts(pools, total_current, tolerance_current), 0.0)

    return [
        _pool_result(
            p, injection_amounts[p.id], rebalance_amounts[p.id], hybrid_amounts[p.id],
            total_current, total_after, commission_pct, commission_min,
        )
        for p in pools
    ]


async def simulate_rebalancing(
    db: AsyncSession,
    portfolio_id: int,
    external_injection: float = 0.0,
    commission_pct: float = 0.0,
    commission_min: float = 0.0,
) -> dict | None:
    """The rebalancing page's simulation (`POST /api/dashboard/rebalancing`), read-only: the
    portfolio's pools valued today plus its cash and an optional external injection. None when
    the portfolio has no active pool."""
    from app.services.dashboard_service import get_liquidity_eur
    from app.services.valuation_service import load_pool_values

    pools, pool_values = await load_pool_values(db, portfolio_id)
    if not pools:
        return None
    liquidity_eur = await get_liquidity_eur(db, portfolio_id)

    pool_inputs = [
        PoolRebalanceInput(
            id=pool.id, name=pool.name, strategy=pool.strategy,
            target_pct=pool.target_pct, current_value=pool_values[pool.id],
        )
        for pool in pools
    ]
    results = compute_rebalancing(
        pool_inputs, liquidity_eur, external_injection,
        commission_pct=commission_pct,
        commission_min=commission_min,
        tolerance_ok_pct=await get_tolerance_ok_pct(db),
    )

    total_current = sum(p.current_value for p in pool_inputs)
    total_apport = liquidity_eur + external_injection
    return {
        "total_current": r2(total_current),
        "total_apport": r2(total_apport),
        "total_after": r2(total_current + total_apport),
        "liquidity_available": r2(liquidity_eur),
        "external_injection": r2(external_injection),
        "injection_total_needed": compute_injection_total_needed(pool_inputs),
        "injection_blocking_pools": [
            {"id": p.id, "name": p.name, "current_value": r2(p.current_value)}
            for p in find_untargeted_pools_with_value(pool_inputs)
        ],
        "pools": [r.__dict__ for r in results],
    }
