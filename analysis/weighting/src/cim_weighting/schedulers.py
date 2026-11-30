"""Weighting algorithms: what decides which chord is played next.

A :class:`Scheduler` has two parts, matching how the app works. Between
sessions, ``session_weights`` turns the recorded history into a probability
for each chord (the app caches these until the session is reset). Within a
session, ``trial_adjustment`` may modify those probabilities using the
trials played so far in the session; the app currently does not, which is
:func:`unadjusted`.

A new algorithm is a function with the :data:`SessionWeights` signature (and,
if needed, one with the :data:`TrialAdjustment` signature) wrapped in a
``Scheduler``.
"""

import datetime
from collections.abc import Callable, Sequence

import attrs
import numpy as np

from . import history, production


@attrs.frozen
class Context:
    """What a scheduler may look at when a session starts.

    ``history`` holds every completed session, oldest first, including those
    from earlier levels. The app only uses the sessions recorded at the
    current level, which is ``level_history``.
    """

    history: Sequence[history.Session]
    n_chords: int
    target_number: int
    now: datetime.datetime

    @property
    def level_history(self) -> tuple[history.Session, ...]:
        return tuple(s for s in self.history if s.n_chords == self.n_chords)


type SessionWeights = Callable[[Context], history.FloatArray]
type TrialAdjustment = Callable[
    [history.FloatArray, Sequence[history.Trial], int], history.FloatArray
]


def unadjusted(
    weights: history.FloatArray, trials: Sequence[history.Trial], target_number: int
) -> history.FloatArray:
    """Draw every trial of the session from the same weights."""
    return weights


@attrs.frozen
class Scheduler:
    name: str
    session_weights: SessionWeights
    trial_adjustment: TrialAdjustment = unadjusted


def uniform_weights(context: Context) -> history.FloatArray:
    return np.full(context.n_chords, 1.0 / context.n_chords)


def production_weights(
    context: Context,
    *,
    wrong_weight: float = 5.0,
    mistaken_for_weight: float = 1.5,
    threshold: float = 5,
) -> history.FloatArray:
    """What ``get_current_coefficients`` in cim.js computes."""
    return production.current_coefficients(
        context.level_history,
        context.n_chords,
        context.target_number,
        context.now,
        wrong_weight=wrong_weight,
        mistaken_for_weight=mistaken_for_weight,
        threshold=threshold,
    )


def rate_weights(
    context: Context,
    *,
    wrong_weight: float = 5.0,
    mistaken_for_weight: float = 1.5,
    prior_strength: float = 10.0,
    half_life: float | None = None,
) -> history.FloatArray:
    """The production coefficients computed from rates instead of counts.

    The un-normalized coefficient of chord ``i`` is::

        1 + (wrong_weight - 1) * e_i + mistaken_for_weight * f_i

    where ``e_i`` is the fraction of the times ``i`` was played that it was
    answered wrongly, and ``f_i`` is the sum over the other chords ``k`` of
    the fraction of the times ``k`` was played that ``i`` was chosen. If
    every chord has been played equally often this is proportional to the
    production coefficient; unlike it, it does not depend on how many times
    each chord has been played.

    Each chord's rates are shrunk towards the error rate pooled over all
    chords, as if ``prior_strength`` extra trials at the pooled rate (with
    the wrong answers spread evenly) had been observed, so that chords with
    little data get an average weight rather than an extreme one. The same
    floors as production are applied.

    If ``half_life`` is ``None``, the sessions production would merge are
    used. Otherwise every session at the level is used, with a session that
    is ``k`` sessions old discounted by ``0.5 ** (k / half_life)``.
    """
    n_chords = context.n_chords
    level_history = context.level_history
    if half_life is None:
        sessions = production.recent_sessions(
            level_history, context.target_number, context.now
        )
        discounts = np.ones(len(sessions))
    else:
        sessions = level_history
        discounts = 0.5 ** (np.arange(len(sessions))[::-1] / half_life)

    matrix = np.zeros((n_chords, n_chords))
    for session, discount in zip(sessions, discounts, strict=True):
        matrix += discount * session.confusion

    played = matrix.sum(axis=1)
    total = played.sum()
    pooled_wrong = (total - np.trace(matrix)) / total if total > 0 else 0.0
    pooled_pair = pooled_wrong / max(n_chords - 1, 1)

    denominator = (played + prior_strength)[:, None]
    with np.errstate(invalid="ignore", divide="ignore"):
        rates = (matrix + prior_strength * pooled_pair) / denominator
    rates = np.where(denominator > 0, rates, pooled_pair)
    np.fill_diagonal(rates, 0.0)

    coefficients = (
        1.0
        + (wrong_weight - 1.0) * rates.sum(axis=1)
        + mistaken_for_weight * rates.sum(axis=0)
    )
    return production.normalize_with_floors(
        coefficients,
        np.zeros(n_chords, dtype=bool),
        production.minimum_weights(n_chords),
    )


def streak_penalty(factor: float) -> TrialAdjustment:
    """Make the chord that was just played less likely to be played again.

    After a run of ``r`` consecutive presentations of a chord, its weight is
    multiplied by ``factor ** r`` and the weights are renormalized. With
    ``factor=0`` a chord is never played twice in a row.
    """

    def adjust(
        weights: history.FloatArray,
        trials: Sequence[history.Trial],
        target_number: int,
    ) -> history.FloatArray:
        if not trials:
            return weights
        last = trials[-1].presented
        run = 0
        for trial in reversed(trials):
            if trial.presented != last:
                break
            run += 1
        adjusted = weights.copy()
        adjusted[last] *= factor**run
        total = adjusted.sum()
        if total <= 0:
            return weights
        return adjusted / total

    return adjust


def minimum_gap(delay: int) -> TrialAdjustment:
    """Keep a chord from returning until ``delay`` other trials have passed.

    This is the "enforced delay" of Kellman's ARTS scheduler, whose stated
    purpose is that the answer should no longer be in working memory when
    the item comes back. The chords played in the last ``delay`` trials get
    zero weight, except that at least two chords always stay eligible (most
    recently played ones last), so that with few chords the order does not
    become a fixed cycle.
    """

    def adjust(
        weights: history.FloatArray,
        trials: Sequence[history.Trial],
        target_number: int,
    ) -> history.FloatArray:
        eligible = weights > 0
        allowed = int(eligible.sum()) - 2
        if allowed <= 0 or delay <= 0:
            return weights
        recent: list[int] = []
        for trial in reversed(trials[-delay:] if delay else ()):
            if trial.presented not in recent:
                recent.append(trial.presented)
        adjusted = weights.copy()
        adjusted[recent[:allowed]] = 0.0
        return adjusted / adjusted.sum()

    return adjust


def run_cap(limit: int) -> TrialAdjustment:
    """Never play the same chord more than ``limit`` times in a row.

    Shorter runs are left alone, so unlike a ban on repeats this does not
    turn two-chord levels into strict alternation.
    """

    def adjust(
        weights: history.FloatArray,
        trials: Sequence[history.Trial],
        target_number: int,
    ) -> history.FloatArray:
        if len(trials) < limit:
            return weights
        last = trials[-1].presented
        if any(trial.presented != last for trial in trials[-limit:]):
            return weights
        adjusted = weights.copy()
        adjusted[last] = 0.0
        total = adjusted.sum()
        if total <= 0:
            return weights
        return adjusted / total

    return adjust


def session_quota(
    weights: history.FloatArray, trials: Sequence[history.Trial], target_number: int
) -> history.FloatArray:
    """Draw without replacement from a session's worth of presentations.

    Chord ``i`` starts the session with a quota of ``target_number * w_i``
    presentations, and the probability of each chord is proportional to what
    is left of its quota. A chord is never played more often than its quota
    rounded up, which removes most of the session-to-session variation in
    how often each chord is heard and makes it unlikely (though not
    impossible) that a chord with a quota of 1 or more is skipped. Once the
    quotas are used up the unadjusted weights apply.
    """
    counts = np.bincount(
        [trial.presented for trial in trials], minlength=len(weights)
    )
    remaining = np.clip(target_number * weights - counts, 0.0, None)
    total = remaining.sum()
    if total <= 1e-9:
        return weights
    return remaining / total


def chain(*adjustments: TrialAdjustment) -> TrialAdjustment:
    """Apply several adjustments in order, each to the output of the last."""

    def adjust(
        weights: history.FloatArray,
        trials: Sequence[history.Trial],
        target_number: int,
    ) -> history.FloatArray:
        for adjustment in adjustments:
            weights = adjustment(weights, trials, target_number)
        return weights

    return adjust


def uniform(name: str = "uniform") -> Scheduler:
    return Scheduler(name=name, session_weights=uniform_weights)


def production_scheduler(
    name: str = "production",
    *,
    wrong_weight: float = 5.0,
    mistaken_for_weight: float = 1.5,
    threshold: float = 5,
    trial_adjustment: TrialAdjustment = unadjusted,
) -> Scheduler:
    """The app's current algorithm, optionally with different constants."""

    def weights(context: Context) -> history.FloatArray:
        return production_weights(
            context,
            wrong_weight=wrong_weight,
            mistaken_for_weight=mistaken_for_weight,
            threshold=threshold,
        )

    return Scheduler(name=name, session_weights=weights, trial_adjustment=trial_adjustment)


def rate_scheduler(
    name: str = "rate",
    *,
    wrong_weight: float = 5.0,
    mistaken_for_weight: float = 1.5,
    prior_strength: float = 10.0,
    half_life: float | None = None,
    trial_adjustment: TrialAdjustment = unadjusted,
) -> Scheduler:
    """:func:`rate_weights` as a scheduler."""

    def weights(context: Context) -> history.FloatArray:
        return rate_weights(
            context,
            wrong_weight=wrong_weight,
            mistaken_for_weight=mistaken_for_weight,
            prior_strength=prior_strength,
            half_life=half_life,
        )

    return Scheduler(name=name, session_weights=weights, trial_adjustment=trial_adjustment)
