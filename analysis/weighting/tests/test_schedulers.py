import datetime
from collections.abc import Sequence

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st

from cim_weighting import history, schedulers

from . import strategies

NOW = strategies.EPOCH + datetime.timedelta(days=31)

SCHEDULERS = (
    schedulers.uniform(),
    schedulers.production_scheduler(),
    schedulers.production_scheduler(mistaken_for_weight=0.0),
    schedulers.rate_scheduler(),
    schedulers.rate_scheduler(prior_strength=0.0),
    schedulers.rate_scheduler(half_life=3.0, mistaken_for_weight=0.5),
)


def context(
    sessions: Sequence[history.Session], n_chords: int
) -> schedulers.Context:
    return schedulers.Context(
        history=sessions, n_chords=n_chords, target_number=25, now=NOW
    )


def single_session(matrix: history.IntArray) -> schedulers.Context:
    session = history.Session(start_time=NOW - datetime.timedelta(hours=1), confusion=matrix)
    return context([session], matrix.shape[0])


@pytest.mark.parametrize("scheduler", SCHEDULERS, ids=lambda s: s.name)
@given(level_history=strategies.level_histories())
def test_session_weights_are_a_distribution_respecting_minimums(
    scheduler: schedulers.Scheduler, level_history: tuple[history.Session, ...]
) -> None:
    n_chords = level_history[0].n_chords if level_history else 4
    weights = scheduler.session_weights(context(level_history, n_chords))

    assert weights.shape == (n_chords,)
    assert weights.sum() == pytest.approx(1.0)
    if scheduler.name != "uniform":
        assert (weights >= 1 / (10 + n_chords) - 1e-12).all()
        assert weights[-1] >= 1 / n_chords - 1e-12


@pytest.mark.parametrize("scheduler", SCHEDULERS, ids=lambda s: s.name)
def test_no_history_gives_uniform_weights(scheduler: schedulers.Scheduler) -> None:
    np.testing.assert_allclose(scheduler.session_weights(context([], 5)), 0.2)


def test_only_sessions_at_the_current_level_are_used() -> None:
    earlier = history.Session(
        start_time=NOW - datetime.timedelta(hours=2),
        confusion=np.array([[5, 20], [0, 25]]),
    )
    current = history.Session(
        start_time=NOW - datetime.timedelta(hours=1),
        confusion=np.array([[10, 0, 0], [0, 10, 0], [0, 5, 5]]),
    )
    ctx = context([earlier, current], 3)

    assert ctx.level_history == (current,)
    for scheduler in SCHEDULERS:
        np.testing.assert_allclose(
            scheduler.session_weights(ctx),
            scheduler.session_weights(context([current], 3)),
        )


@given(
    n_chords=st.integers(2, 14),
    played=st.integers(5, 40),
    data=st.data(),
)
def test_rate_weights_match_production_when_exposure_is_equal(
    n_chords: int, played: int, data: st.DataObject
) -> None:
    matrix = np.zeros((n_chords, n_chords), dtype=np.int64)
    for i in range(n_chords):
        wrong = data.draw(st.integers(0, played))
        chosen = data.draw(st.integers(0, n_chords - 2))
        matrix[i, i] = played - wrong
        matrix[i, chosen + (chosen >= i)] = wrong
    ctx = single_session(matrix)

    np.testing.assert_allclose(
        schedulers.rate_weights(ctx, prior_strength=0.0),
        schedulers.production_weights(ctx),
    )


@given(
    matrix=strategies.confusion_matrices(max_count=30),
    row=st.integers(0, 13),
    factor=st.integers(2, 6),
)
def test_rate_weights_do_not_depend_on_how_often_a_chord_was_played(
    matrix: history.IntArray, row: int, factor: int
) -> None:
    n_chords = matrix.shape[0]
    matrix = matrix + np.eye(n_chords, dtype=np.int64)
    more = matrix.copy()
    more[row % n_chords] *= factor

    np.testing.assert_allclose(
        schedulers.rate_weights(single_session(more), prior_strength=0.0),
        schedulers.rate_weights(single_session(matrix), prior_strength=0.0),
    )


def test_rate_weights_shrink_towards_the_pooled_rate() -> None:
    # The second chord was wrong on its only two trials. Unshrunk, that is a
    # 100% error rate; with a prior it is pulled most of the way back.
    matrix = np.array([[45, 5, 0], [2, 0, 0], [0, 5, 45]])
    unshrunk = schedulers.rate_weights(single_session(matrix), prior_strength=0.0)
    shrunk = schedulers.rate_weights(single_session(matrix), prior_strength=10.0)
    assert unshrunk[1] > shrunk[1] > shrunk[0]


def test_rate_weights_half_life_discounts_older_sessions() -> None:
    hard_then = np.array([[5, 20, 0], [0, 25, 0], [0, 0, 25]])
    easy_now = np.array([[25, 0, 0], [0, 25, 0], [0, 0, 25]])
    sessions = [
        history.Session(start_time=NOW - datetime.timedelta(hours=10 - i), confusion=m)
        for i, m in enumerate([hard_then] + [easy_now] * 4)
    ]
    ctx = context(sessions, 3)

    slow = schedulers.rate_weights(ctx, half_life=50.0)
    fast = schedulers.rate_weights(ctx, half_life=0.5)
    assert slow[0] > fast[0]
    np.testing.assert_allclose(fast, 1 / 3, atol=0.02)


@given(
    weights=st.lists(st.floats(0.05, 1), min_size=2, max_size=14),
    data=st.data(),
)
def test_streak_penalty_of_zero_never_repeats(
    weights: Sequence[float], data: st.DataObject
) -> None:
    base = np.array(weights) / sum(weights)
    trials = data.draw(strategies.trial_sequences(len(weights)).filter(len))

    adjusted = schedulers.streak_penalty(0.0)(base, trials, 25)

    assert adjusted[trials[-1].presented] == 0.0
    assert adjusted.sum() == pytest.approx(1.0)


def test_streak_penalty_grows_with_the_run() -> None:
    base = np.array([0.6, 0.3, 0.1])
    adjust = schedulers.streak_penalty(0.5)
    other = history.Trial(presented=1, chosen=1)
    repeat = history.Trial(presented=0, chosen=0)

    weights = [adjust(base, [other] + [repeat] * run, 25)[0] for run in range(4)]

    assert weights == sorted(weights, reverse=True)
    assert weights[1] == pytest.approx(0.3 / 0.7)
    assert weights[3] == pytest.approx(0.075 / 0.475)


@pytest.mark.parametrize(
    "adjustment",
    [schedulers.unadjusted, schedulers.streak_penalty(0.3), schedulers.session_quota],
)
def test_adjustments_leave_the_first_trial_alone(
    adjustment: schedulers.TrialAdjustment,
) -> None:
    base = np.array([0.6, 0.3, 0.1])
    np.testing.assert_allclose(adjustment(base, [], 25), base)


def test_streak_penalty_with_one_chord_keeps_playing_it() -> None:
    base = np.array([1.0])
    trials = [history.Trial(presented=0, chosen=0)]
    np.testing.assert_allclose(schedulers.streak_penalty(0.0)(base, trials, 25), base)


@given(
    weights=st.lists(st.floats(0.05, 1), min_size=1, max_size=14),
    target_number=st.integers(1, 40),
    seed=st.integers(0, 2**32 - 1),
)
def test_session_quota_bounds_presentations(
    weights: Sequence[float], target_number: int, seed: int
) -> None:
    base = np.array(weights) / sum(weights)
    rng = np.random.default_rng(seed)
    trials: list[history.Trial] = []
    for _ in range(target_number):
        adjusted = schedulers.session_quota(base, trials, target_number)
        assert adjusted.sum() == pytest.approx(1.0)
        chord = int(rng.choice(len(base), p=adjusted / adjusted.sum()))
        trials.append(history.Trial(presented=chord, chosen=chord))

    counts = np.bincount([t.presented for t in trials], minlength=len(base))
    quota = target_number * base
    assert (counts <= np.ceil(quota - 1e-9)).all()


def test_session_quota_reverts_to_weights_after_the_target() -> None:
    base = np.array([0.5, 0.5])
    trials = [history.Trial(presented=i % 2, chosen=0) for i in range(4)]
    np.testing.assert_allclose(schedulers.session_quota(base, trials, 4), base)


def test_chain_applies_adjustments_in_order() -> None:
    base = np.array([0.5, 0.25, 0.25])
    trials = [history.Trial(presented=0, chosen=0)]
    chained = schedulers.chain(schedulers.session_quota, schedulers.streak_penalty(0.0))

    quota_only = schedulers.session_quota(base, trials, 4)
    np.testing.assert_allclose(quota_only, [1 / 3, 1 / 3, 1 / 3])
    np.testing.assert_allclose(chained(base, trials, 4), [0.0, 0.5, 0.5])


def played(*chords: int) -> list[history.Trial]:
    return [history.Trial(presented=chord, chosen=chord) for chord in chords]


@pytest.mark.parametrize(
    "delay, trials, expected_zero",
    [
        pytest.param(1, played(0), {0}, id="last-chord-excluded"),
        pytest.param(2, played(0, 1), {0, 1}, id="last-two-excluded"),
        pytest.param(2, played(1, 1), {1}, id="repeat-counts-once"),
        pytest.param(3, played(0, 1, 2), {1, 2}, id="two-chords-stay-eligible"),
        pytest.param(0, played(0), set(), id="zero-delay"),
        pytest.param(2, [], set(), id="start-of-session"),
    ],
)
def test_minimum_gap(
    delay: int, trials: Sequence[history.Trial], expected_zero: set[int]
) -> None:
    base = np.array([0.4, 0.3, 0.2, 0.1])
    adjusted = schedulers.minimum_gap(delay)(base, trials, 25)

    assert set(np.flatnonzero(adjusted == 0.0).tolist()) == expected_zero
    assert adjusted.sum() == pytest.approx(1.0)


def test_minimum_gap_with_two_chords_changes_nothing() -> None:
    base = np.array([0.7, 0.3])
    np.testing.assert_allclose(schedulers.minimum_gap(1)(base, played(0), 25), base)


@pytest.mark.parametrize(
    "trials, capped",
    [
        pytest.param(played(1, 0, 0), False, id="run-of-two"),
        pytest.param(played(0, 0, 0), True, id="run-of-three"),
        pytest.param(played(0, 0), False, id="session-shorter-than-limit"),
        pytest.param(played(0, 0, 0, 1), False, id="run-broken"),
    ],
)
def test_run_cap(trials: Sequence[history.Trial], capped: bool) -> None:
    base = np.array([0.6, 0.4])
    adjusted = schedulers.run_cap(3)(base, trials, 25)
    np.testing.assert_allclose(adjusted, [0.0, 1.0] if capped else base)


def test_run_cap_with_one_chord_keeps_playing_it() -> None:
    base = np.array([1.0])
    np.testing.assert_allclose(schedulers.run_cap(2)(base, played(0, 0), 25), base)
