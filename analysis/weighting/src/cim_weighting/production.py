"""A port of the weighting algorithm in ``js/cim.js``.

The functions here mirror ``calculate_coefficients``, ``merge_matrices``,
``get_current_coefficients`` and ``random_elem``. The tests run the real
JavaScript under Node and compare, so changes to cim.js that alter the
weights will show up as test failures here.
"""

import datetime
from collections.abc import Sequence

import numpy as np

from . import history

WEEK = datetime.timedelta(days=7)

# The app caps the "complete session" length at 25 even if the profile's
# target number is higher.
COMPLETE_SESSION_CAP = 25


def minimum_weights(n_chords: int, floor_offset: int = 10) -> history.FloatArray:
    """Minimum probability per chord: ``1/(10 + N)``, or ``1/N`` for the newest."""
    minimums = np.full(n_chords, 1.0 / (floor_offset + n_chords))
    minimums[-1] = 1.0 / n_chords
    return minimums


def normalize_with_floors(
    raw: history.FloatArray,
    fixed: Sequence[bool] | np.ndarray,
    minimums: history.FloatArray,
) -> history.FloatArray:
    """Normalize ``raw`` to sum to 1 without moving the ``fixed`` entries.

    Entries where ``fixed`` is true keep their value. The others are scaled
    to take up the remaining probability; whenever one falls below its
    minimum it is pinned at the minimum and the rest are rescaled, one entry
    at a time in index order, as cim.js does.
    """
    values = np.array(raw, dtype=np.float64)
    mask = np.array(fixed, dtype=bool)
    for _ in range(len(values) + 1):
        free = ~mask
        if free.any():
            norm_to = 1.0 - values[mask].sum()
            values[free] = values[free] / (values[free].sum() / norm_to)
        below = np.flatnonzero(values < minimums)
        if len(below) == 0:
            break
        mask[below[0]] = True
        values[below[0]] = minimums[below[0]]
    return values


def calculate_coefficients(
    matrix: history.IntArray | history.FloatArray,
    wrong_weight: float = 5.0,
    mistaken_for_weight: float = 1.5,
    threshold: float = 5,
) -> history.FloatArray:
    """Probability of playing each chord, from a merged confusion matrix.

    The un-normalized coefficient of chord ``i`` is its number of correct
    answers, plus ``wrong_weight`` for each time it was played and answered
    wrongly, plus ``mistaken_for_weight`` for each time it was wrongly
    chosen. Chords played fewer than ``threshold`` times are fixed at
    ``1/N``.
    """
    matrix = np.asarray(matrix, dtype=np.float64)
    n_chords = matrix.shape[0]
    correct = np.diag(matrix)
    chances = matrix.sum(axis=1)
    wrong = chances - correct
    mistaken_for = matrix.sum(axis=0) - correct

    coefficients = correct + wrong_weight * wrong + mistaken_for_weight * mistaken_for
    mask = chances < threshold
    coefficients[mask] = 1.0 / n_chords
    return normalize_with_floors(coefficients, mask, minimum_weights(n_chords))


def recent_sessions(
    level_history: Sequence[history.Session],
    target_number: int,
    now: datetime.datetime,
) -> tuple[history.Session, ...]:
    """The sessions that ``get_current_coefficients`` merges.

    ``level_history`` holds the sessions recorded at the current level only.
    They are kept if they started less than a week before a reference time.
    With more than one session recorded, the reference is the start of the
    latest session that reached ``min(target_number, 25)`` identifications
    (if there is none, every session is kept); otherwise it is ``now``.
    Shorter sessions inside the window are merged as well.
    """
    reference: datetime.datetime | None = now
    if len(level_history) > 1:
        complete = min(target_number, COMPLETE_SESSION_CAP)
        reference = max(
            (s.start_time for s in level_history if s.identifications >= complete),
            default=None,
        )
    if reference is None:
        return tuple(level_history)
    return tuple(s for s in level_history if reference - s.start_time < WEEK)


def merge_matrices(
    sessions: Sequence[history.Session], n_chords: int
) -> history.IntArray:
    merged = np.zeros((n_chords, n_chords), dtype=np.int64)
    for session in sessions:
        merged += session.confusion
    return merged


def current_coefficients(
    level_history: Sequence[history.Session],
    n_chords: int,
    target_number: int,
    now: datetime.datetime,
    wrong_weight: float = 5.0,
    mistaken_for_weight: float = 1.5,
    threshold: float = 5,
) -> history.FloatArray:
    """The weights the app would use for a session starting at ``now``."""
    sessions = recent_sessions(level_history, target_number, now)
    matrix = merge_matrices(sessions, n_chords)
    return calculate_coefficients(
        matrix,
        wrong_weight=wrong_weight,
        mistaken_for_weight=mistaken_for_weight,
        threshold=threshold,
    )


def draw(weights: history.FloatArray, uniform: float) -> int:
    """Pick an index the way ``random_elem`` does, given ``Math.random()``."""
    cumulative = np.cumsum(weights)
    return min(int(np.searchsorted(cumulative, uniform, side="left")), len(weights) - 1)
