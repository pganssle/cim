"""Hypothesis strategies shared between test modules."""

import datetime

import numpy as np
from hypothesis import strategies as st
from hypothesis.extra import numpy as hnp

from cim_weighting import history

EPOCH = datetime.datetime(2024, 1, 1, tzinfo=datetime.UTC)
MAX_CHORDS = 14


def confusion_matrices(
    n_chords: int | None = None, max_count: int = 60
) -> st.SearchStrategy[history.IntArray]:
    sizes = st.integers(1, MAX_CHORDS) if n_chords is None else st.just(n_chords)
    return sizes.flatmap(
        lambda n: hnp.arrays(np.int64, (n, n), elements=st.integers(0, max_count))
    )


@st.composite
def level_histories(
    draw: st.DrawFn, min_chords: int = 1, max_sessions: int = 12
) -> tuple[history.Session, ...]:
    """Sessions at a single level, in chronological order."""
    n_chords = draw(st.integers(min_chords, MAX_CHORDS))
    offsets = draw(
        st.lists(
            st.floats(0, 30, allow_nan=False), max_size=max_sessions, unique=True
        )
    )
    return tuple(
        history.Session(
            start_time=EPOCH + datetime.timedelta(days=offset),
            confusion=draw(confusion_matrices(n_chords, max_count=15)),
        )
        for offset in sorted(offsets)
    )


@st.composite
def trial_sequences(
    draw: st.DrawFn, n_chords: int, max_size: int = 40
) -> tuple[history.Trial, ...]:
    chord = st.integers(0, n_chords - 1)
    return tuple(
        history.Trial(presented=presented, chosen=chosen)
        for presented, chosen in draw(
            st.lists(st.tuples(chord, chord), max_size=max_size)
        )
    )
