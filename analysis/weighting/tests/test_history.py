import datetime
import json
import pathlib
from typing import Any

import numpy as np
import pytest

from cim_weighting import chords, history

START = datetime.datetime(2024, 3, 1, 9, tzinfo=datetime.UTC)
NAMES = ("red", "yellow", "blue", "black")


def test_trial_correct() -> None:
    assert history.Trial(presented=1, chosen=1).correct
    assert not history.Trial(presented=1, chosen=0).correct


def test_session_from_trials() -> None:
    trials = [history.Trial(0, 0), history.Trial(1, 0), history.Trial(1, 1), history.Trial(1, 0)]
    session = history.Session.from_trials(START, 3, trials)

    np.testing.assert_array_equal(session.confusion, [[1, 0, 0], [2, 1, 0], [0, 0, 0]])
    assert session.n_chords == 3
    assert session.identifications == 4
    assert session.correct == 2
    assert session.trials == tuple(trials)


def test_session_confusion_is_read_only() -> None:
    source = np.zeros((2, 2), dtype=np.int64)
    session = history.Session(start_time=START, confusion=source)
    source[0, 0] = 5

    assert session.identifications == 0
    with pytest.raises(ValueError):
        session.confusion[0, 0] = 1


def entry(start: float, matrix: dict[str, dict[str, int]]) -> dict[str, Any]:
    total = sum(sum(row.values()) for row in matrix.values())
    return {
        "current_chord": "blue",
        "start_time": start,
        "updated_time": start + 60,
        "correct": 0,
        "identifications": total,
        "confusion_matrix": matrix,
        "notes": {"correct": 0, "identifications": 0, "confusion_matrix": {}},
        "done": True,
    }


@pytest.fixture
def state_file(tmp_path: pathlib.Path) -> pathlib.Path:
    state = {
        "format_version": 1,
        "exported_at": 1700000500.0,
        "state": {
            "profiles": {
                "100": {"id": 100, "name": "Guest"},
                "101": {"id": 101, "name": "Kid"},
            },
            "current_profile": 101,
        },
        "history": {
            "100": {"yellow": []},
            "101": {
                "blue": [
                    entry(1700000000.0, {"red": {"red": 3}, "blue": {"red": 2, "blue": 1}}),
                    entry(1700000100.0, {}),
                    entry(1700000200.0, {"red": {"black": 1}}),
                    entry(1700000300.0, {"black": {"red": 1}}),
                    entry(1700000400.0, {"yellow": {"yellow": 4}}),
                ],
                "yellow": [entry(1699990000.0, {"yellow": {"red": 1}})],
                "not-a-chord": [entry(1700000000.0, {"red": {"red": 1}})],
            },
            "999": {"yellow": [entry(1700000000.0, {"red": {"red": 2}})]},
        },
    }
    path = tmp_path / "cim_state.json"
    path.write_text(json.dumps(state), encoding="utf-8")
    return path


def test_load_state(state_file: pathlib.Path) -> None:
    loaded = history.load_state(state_file, NAMES)

    assert set(loaded) == {"Kid", "profile 999"}
    kid = loaded["Kid"]
    assert set(kid) == {2, 3}

    first, last = kid[3]
    np.testing.assert_array_equal(first.confusion, [[3, 0, 0], [0, 0, 0], [2, 0, 1]])
    assert first.start_time == datetime.datetime.fromtimestamp(1700000000, datetime.UTC)
    assert first.trials == ()
    assert last.identifications == 4

    np.testing.assert_array_equal(kid[2][0].confusion, [[0, 0], [1, 0]])
    assert loaded["profile 999"][2][0].correct == 2


def test_load_state_with_the_real_chord_list(state_file: pathlib.Path) -> None:
    names = [chord.name for chord in chords.load_chords()]
    assert set(history.load_state(state_file, names)["Kid"]) == {2, 3}
