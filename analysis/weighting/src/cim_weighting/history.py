"""Training history: trials, sessions, and the app's exported state files."""

import datetime
import json
import pathlib
from collections.abc import Mapping, Sequence
from typing import Any

import attrs
import numpy as np
import numpy.typing as npt

type IntArray = npt.NDArray[np.int64]
type FloatArray = npt.NDArray[np.float64]


@attrs.frozen
class Trial:
    """One identification: the chord played and the flag chosen.

    Chords are identified by their index in the order they are introduced.
    """

    presented: int
    chosen: int

    @property
    def correct(self) -> bool:
        return self.presented == self.chosen


def _read_only(array: npt.ArrayLike) -> IntArray:
    out = np.array(array, dtype=np.int64)
    out.setflags(write=False)
    return out


@attrs.frozen(eq=False)
class Session:
    """A session at one level, as the app records it.

    ``confusion[i, j]`` counts the trials where chord ``i`` was played and
    chord ``j`` was chosen; its shape is ``(n_chords, n_chords)``. ``trials``
    keeps the order of presentation, which the app does not record, so it is
    empty for sessions loaded from exported state.
    """

    start_time: datetime.datetime
    confusion: IntArray = attrs.field(converter=_read_only)
    trials: tuple[Trial, ...] = ()

    @classmethod
    def from_trials(
        cls, start_time: datetime.datetime, n_chords: int, trials: Sequence[Trial]
    ) -> "Session":
        confusion = np.zeros((n_chords, n_chords), dtype=np.int64)
        for trial in trials:
            confusion[trial.presented, trial.chosen] += 1
        return cls(start_time=start_time, confusion=confusion, trials=tuple(trials))

    @property
    def n_chords(self) -> int:
        return self.confusion.shape[0]

    @property
    def identifications(self) -> int:
        return int(self.confusion.sum())

    @property
    def correct(self) -> int:
        return int(np.trace(self.confusion))


def _session_from_json(
    entry: Mapping[str, Any], chord_index: Mapping[str, int], n_chords: int
) -> Session | None:
    confusion = np.zeros((n_chords, n_chords), dtype=np.int64)
    for presented, row in entry.get("confusion_matrix", {}).items():
        for chosen, count in row.items():
            i = chord_index.get(presented, n_chords)
            j = chord_index.get(chosen, n_chords)
            if i >= n_chords or j >= n_chords:
                return None
            confusion[i, j] += count
    start_time = datetime.datetime.fromtimestamp(
        entry["start_time"], tz=datetime.UTC
    )
    return Session(start_time=start_time, confusion=confusion)


def load_state(
    path: pathlib.Path, chord_names: Sequence[str]
) -> Mapping[str, Mapping[int, tuple[Session, ...]]]:
    """Read session histories from a state file exported by the app.

    Returns ``{profile name: {number of chords at the level: sessions}}``.
    Both the versioned export format (``format_version``/``state``/
    ``history``) and the older one without ``format_version`` are accepted;
    only the chord confusion matrices and start times are used. Sessions with
    no identifications are dropped, as are sessions that mention a chord that
    is not part of their level (the app's own ``merge_matrices`` cannot
    handle those either).
    """
    data = json.loads(path.read_text(encoding="utf-8"))
    chord_index = {name: i for i, name in enumerate(chord_names)}
    profiles = data["state"]["profiles"]

    out: dict[str, dict[int, tuple[Session, ...]]] = {}
    for profile_id, levels in data["history"].items():
        name = profiles.get(profile_id, {}).get("name", f"profile {profile_id}")
        by_level: dict[int, tuple[Session, ...]] = {}
        for level_name, entries in levels.items():
            if level_name not in chord_index:
                continue
            n_chords = chord_index[level_name] + 1
            sessions = tuple(
                session
                for entry in entries
                if (session := _session_from_json(entry, chord_index, n_chords))
                is not None
                and session.identifications > 0
            )
            if sessions:
                by_level[n_chords] = sessions
        if by_level:
            out[name] = by_level
    return out
