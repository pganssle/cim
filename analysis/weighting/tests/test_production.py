import datetime
from collections.abc import Sequence

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st

from cim_weighting import history, production

from . import strategies

EPOCH = strategies.EPOCH


def session(days: float, identifications: int, n_chords: int = 2) -> history.Session:
    confusion = np.zeros((n_chords, n_chords), dtype=np.int64)
    confusion[0, 0] = identifications
    return history.Session(
        start_time=EPOCH + datetime.timedelta(days=days), confusion=confusion
    )


@given(matrix=strategies.confusion_matrices())
def test_coefficients_are_a_distribution_respecting_minimums(
    matrix: history.IntArray,
) -> None:
    n_chords = matrix.shape[0]
    weights = production.calculate_coefficients(matrix)

    assert weights.sum() == pytest.approx(1.0)
    assert (weights >= 1 / (10 + n_chords) - 1e-12).all()
    assert weights[-1] >= 1 / n_chords - 1e-12


@given(matrix=strategies.confusion_matrices())
def test_chords_below_threshold_get_the_uniform_weight(
    matrix: history.IntArray,
) -> None:
    weights = production.calculate_coefficients(matrix, threshold=5)
    below = matrix.sum(axis=1) < 5
    np.testing.assert_allclose(weights[below], 1 / matrix.shape[0])


def test_worked_example_from_the_issue() -> None:
    # Red and yellow answered correctly once each; blue played once and
    # mistaken for red.
    matrix = np.array([[1, 0, 0], [0, 1, 0], [1, 0, 0]])
    weights = production.calculate_coefficients(matrix, threshold=0)
    np.testing.assert_allclose(weights, np.array([2.5, 1.0, 5.0]) / 8.5)


def test_coefficients_are_counts_not_rates() -> None:
    # Both chords are answered correctly 80% of the time; the first has
    # simply been played four times as often.
    matrix = np.array([[160, 40, 0], [10, 40, 0], [0, 0, 50]])
    weights = production.calculate_coefficients(matrix)
    assert weights[0] > 2 * weights[1]


def test_newest_chord_is_held_at_one_over_n() -> None:
    matrix = np.array([[10, 40, 0], [40, 10, 0], [0, 0, 50]])
    weights = production.calculate_coefficients(matrix)
    assert weights[2] == pytest.approx(1 / 3)
    assert weights[0] == pytest.approx(weights[1])


def test_easy_chord_is_held_at_the_minimum() -> None:
    matrix = np.array([[20, 0, 0], [0, 10, 90], [0, 90, 10]])
    weights = production.calculate_coefficients(matrix)
    assert weights[0] == pytest.approx(1 / 13)


def test_single_chord() -> None:
    np.testing.assert_allclose(
        production.calculate_coefficients(np.array([[30]])), [1.0]
    )


@pytest.mark.parametrize(
    "sessions, target_number, now_days, expected",
    [
        pytest.param([], 25, 0, [], id="no-history"),
        pytest.param([(0, 25)], 25, 1, [0], id="single-recent"),
        pytest.param([(0, 25)], 25, 8, [], id="single-older-than-a-week-ago"),
        pytest.param(
            [(0, 25), (5, 25), (9, 25)], 25, 60, [1, 2], id="window-ends-at-last-complete"
        ),
        pytest.param(
            [(0, 25), (5, 25), (9, 3)], 25, 9, [0, 1, 2], id="short-session-does-not-move-window"
        ),
        pytest.param([(0, 3), (20, 4)], 25, 21, [0, 1], id="no-complete-session-keeps-all"),
        pytest.param([(0, 10), (20, 10)], 10, 21, [1], id="target-below-25"),
        pytest.param([(0, 25), (20, 25)], 200, 21, [1], id="complete-is-capped-at-25"),
        pytest.param([(0, 25), (7, 25)], 25, 7, [1], id="exactly-a-week-is-excluded"),
    ],
)
def test_recent_sessions(
    sessions: Sequence[tuple[float, int]],
    target_number: int,
    now_days: float,
    expected: Sequence[int],
) -> None:
    level_history = [session(days, count) for days, count in sessions]
    now = EPOCH + datetime.timedelta(days=now_days)

    recent = production.recent_sessions(level_history, target_number, now)

    assert [level_history.index(s) for s in recent] == list(expected)


@given(level_history=strategies.level_histories())
def test_current_coefficients_merges_recent_sessions(
    level_history: tuple[history.Session, ...],
) -> None:
    now = EPOCH + datetime.timedelta(days=31)
    n_chords = level_history[0].n_chords if level_history else 3
    recent = production.recent_sessions(level_history, 25, now)
    merged = production.merge_matrices(recent, n_chords)

    assert merged.sum() == sum(s.identifications for s in recent)
    np.testing.assert_allclose(
        production.current_coefficients(level_history, n_chords, 25, now),
        production.calculate_coefficients(merged),
    )


@given(
    weights=st.lists(st.floats(0.01, 1), min_size=1, max_size=14),
    uniform=st.floats(0, 1, exclude_max=True),
)
def test_draw_returns_the_chord_whose_interval_contains_the_number(
    weights: Sequence[float], uniform: float
) -> None:
    normalized = np.array(weights) / sum(weights)
    index = production.draw(normalized, uniform)
    cumulative = np.concatenate([[0.0], np.cumsum(normalized)])
    assert 0 <= index < len(weights)
    assert cumulative[index] <= uniform + 1e-12
    if index < len(weights) - 1:
        assert uniform <= cumulative[index + 1]
