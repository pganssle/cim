from collections.abc import Sequence

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st

from cim_weighting import history, learners, metrics, simulate

START = simulate.Settings(1, 1, 1).start
LEARNER = learners.StaticLearner.from_error_rates(np.zeros(3))


def session(chords: Sequence[int], n_chords: int = 3, wrong: Sequence[int] = ()) -> history.Session:
    trials = [
        history.Trial(presented=chord, chosen=(chord + 1) % n_chords if i in wrong else chord)
        for i, chord in enumerate(chords)
    ]
    return history.Session.from_trials(START, n_chords, trials)


def make_run(*sessions: history.Session, finished: bool = False) -> simulate.Run:
    records = tuple(
        simulate.SessionRecord(
            session=s,
            weights=np.full(s.n_chords, 1 / s.n_chords),
            accuracy=np.linspace(0.5, 1.0, s.n_chords),
        )
        for s in sessions
    )
    return simulate.Run(scheduler="test", records=records, finished=finished, learner=LEARNER)


@pytest.mark.parametrize(
    "chords, expected",
    [
        ([], ()),
        ([0], (1,)),
        ([0, 0, 0], (3,)),
        ([0, 1, 0, 1], (1, 1, 1, 1)),
        ([0, 0, 1, 2, 2, 2, 0], (2, 1, 3, 1)),
    ],
)
def test_run_lengths(chords: Sequence[int], expected: tuple[int, ...]) -> None:
    assert metrics.run_lengths(session(chords)) == expected


@given(chords=st.lists(st.integers(0, 2), min_size=1, max_size=40))
def test_run_lengths_account_for_every_trial(chords: Sequence[int]) -> None:
    lengths = metrics.run_lengths(session(chords))
    run = make_run(session(chords))

    assert sum(lengths) == len(chords)
    assert metrics.longest_run(run) == max(lengths)
    repeats = sum(a == b for a, b in zip(chords, chords[1:]))
    assert metrics.repeat_fraction(run) == pytest.approx(repeats / len(chords))
    assert metrics.run_length_distribution([run], 5).sum() == pytest.approx(1.0)


def test_runs_do_not_span_sessions() -> None:
    run = make_run(session([0, 0]), session([0, 0, 1]))
    assert metrics.longest_run(run) == 2
    assert metrics.repeat_fraction(run) == pytest.approx(2 / 5)


def test_run_length_distribution_counts_trials_and_pools_the_tail() -> None:
    run = make_run(session([0, 1, 1, 2, 2, 2, 2, 0, 0, 0]))
    np.testing.assert_allclose(
        metrics.run_length_distribution([run, run], 3), [0.1, 0.2, 0.7]
    )


def test_presentation_counts_and_share() -> None:
    run = make_run(session([0, 0, 1], n_chords=2), session([2, 2, 2, 0, 1]))

    np.testing.assert_array_equal(
        metrics.presentation_counts(run, 3), [[2, 1, 0], [1, 1, 3]]
    )
    np.testing.assert_allclose(metrics.presentation_share(run, 3), [3 / 8, 2 / 8, 3 / 8])
    np.testing.assert_array_equal(metrics.chords_by_session(run), [2, 3])


def test_per_session_arrays_pad_inactive_chords() -> None:
    run = make_run(session([0, 1], n_chords=2), session([0, 1, 2]))

    weights = metrics.weights_by_session(run, 3)
    accuracy = metrics.accuracy_by_session(run, 3)
    np.testing.assert_allclose(weights, [[0.5, 0.5, np.nan], [1 / 3] * 3])
    np.testing.assert_allclose(accuracy, [[0.5, 1.0, np.nan], [0.5, 0.75, 1.0]])


def test_observed_accuracy() -> None:
    run = make_run(session([0, 1, 2, 0], wrong=[1]), session([0, 1]))
    np.testing.assert_allclose(metrics.observed_accuracy(run), [0.75, 1.0])


def test_sessions_without() -> None:
    run = make_run(
        session([0, 0], n_chords=2), session([0, 1, 1]), session([2, 2, 1])
    )
    np.testing.assert_allclose(metrics.sessions_without(run, 3), [1 / 3, 1 / 3, 1 / 2])


def test_sessions_to_reach_and_finish() -> None:
    run = make_run(
        session([0], n_chords=2), session([0], n_chords=2), session([0]), finished=True
    )
    assert metrics.sessions_to_reach(run, 2) == 0
    assert metrics.sessions_to_reach(run, 3) == 2
    assert metrics.sessions_to_reach(run, 4) is None
    assert metrics.sessions_to_finish(run) == 3


def test_mean_interval() -> None:
    values = np.random.default_rng(0).normal(10.0, 2.0, size=400)
    interval = metrics.mean_interval(values)

    assert interval.mean == pytest.approx(values.mean())
    assert interval.low < interval.mean < interval.high
    assert interval.high - interval.low == pytest.approx(4 * 2.0 / 20, rel=0.2)
    assert metrics.mean_interval(values) == interval
    wide = metrics.mean_interval(values, confidence=0.99)
    assert wide.low < interval.low and wide.high > interval.high


def test_mean_interval_of_constant_values() -> None:
    assert metrics.mean_interval([3.0, 3.0, 3.0]) == metrics.Interval(3.0, 3.0, 3.0)
