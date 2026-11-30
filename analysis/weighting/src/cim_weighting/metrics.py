"""Summaries of simulated runs."""

import itertools
from collections.abc import Sequence

import attrs
import numpy as np

from . import history, simulate


def presentation_counts(run: simulate.Run, n_chords: int) -> history.IntArray:
    """Times each chord was played in each session: ``(sessions, n_chords)``."""
    counts = np.zeros((len(run.records), n_chords), dtype=np.int64)
    for i, record in enumerate(run.records):
        played = record.session.confusion.sum(axis=1)
        counts[i, : len(played)] = played
    return counts


def presentation_share(run: simulate.Run, n_chords: int) -> history.FloatArray:
    """Fraction of all trials in the run on which each chord was played."""
    counts = presentation_counts(run, n_chords).sum(axis=0)
    return counts / counts.sum()


def _padded(rows: Sequence[history.FloatArray], n_chords: int) -> history.FloatArray:
    out = np.full((len(rows), n_chords), np.nan)
    for i, row in enumerate(rows):
        out[i, : len(row)] = row
    return out


def weights_by_session(run: simulate.Run, n_chords: int) -> history.FloatArray:
    """Session weights, ``(sessions, n_chords)``; NaN for inactive chords."""
    return _padded([record.weights for record in run.records], n_chords)


def accuracy_by_session(run: simulate.Run, n_chords: int) -> history.FloatArray:
    """Cue-free accuracy per chord after each session; NaN when inactive."""
    return _padded([record.accuracy for record in run.records], n_chords)


def observed_accuracy(run: simulate.Run) -> history.FloatArray:
    """The score of each session, as the app would display it."""
    return np.array(
        [r.session.correct / r.session.identifications for r in run.records]
    )


def chords_by_session(run: simulate.Run) -> history.IntArray:
    """Number of active chords in each session."""
    return np.array([record.session.n_chords for record in run.records])


def sessions_to_reach(run: simulate.Run, n_chords: int) -> int | None:
    """Sessions played before the level with ``n_chords`` chords started."""
    levels = chords_by_session(run)
    reached = np.flatnonzero(levels >= n_chords)
    return int(reached[0]) if len(reached) else None


def sessions_to_finish(run: simulate.Run) -> int | None:
    """Sessions played until the final level's criterion was met, if it was."""
    return len(run.records) if run.finished else None


def run_lengths(session: history.Session) -> tuple[int, ...]:
    """Lengths of the runs of consecutive identical chords in a session."""
    return tuple(
        len(tuple(group))
        for _, group in itertools.groupby(t.presented for t in session.trials)
    )


def run_length_distribution(
    runs: Sequence[simulate.Run], max_length: int
) -> history.FloatArray:
    """Fraction of trials that belong to a run of each length.

    Entry ``k - 1`` is for runs of length ``k``; the last entry also
    includes all longer runs.
    """
    trials = np.zeros(max_length)
    for run in runs:
        for session in run.sessions:
            for length in run_lengths(session):
                trials[min(length, max_length) - 1] += length
    return trials / trials.sum()


def repeat_fraction(run: simulate.Run) -> float:
    """Fraction of trials that play the same chord as the trial before."""
    repeats = 0
    total = 0
    for session in run.sessions:
        lengths = run_lengths(session)
        repeats += sum(lengths) - len(lengths)
        total += sum(lengths)
    return repeats / total


def longest_run(run: simulate.Run) -> int:
    return max(max(run_lengths(session)) for session in run.sessions)


def sessions_without(run: simulate.Run, n_chords: int) -> history.FloatArray:
    """Fraction of sessions in which each chord was never played, counting
    only sessions where the chord was active."""
    counts = presentation_counts(run, n_chords)
    active = chords_by_session(run)[:, None] > np.arange(n_chords)[None, :]
    with np.errstate(invalid="ignore"):
        return ((counts == 0) & active).sum(axis=0) / active.sum(axis=0)


@attrs.frozen
class Interval:
    mean: float
    low: float
    high: float


def mean_interval(
    values: Sequence[float] | history.FloatArray,
    confidence: float = 0.95,
    resamples: int = 2000,
    seed: int = 0,
) -> Interval:
    """Mean of ``values`` with a percentile bootstrap confidence interval."""
    data = np.asarray(values, dtype=np.float64)
    rng = np.random.default_rng(seed)
    samples = rng.choice(data, size=(resamples, len(data)), replace=True).mean(axis=1)
    tail = (1.0 - confidence) / 2.0
    low, high = np.quantile(samples, [tail, 1.0 - tail])
    return Interval(mean=float(data.mean()), low=float(low), high=float(high))
