"""Compare the Python port against the real js/cim.js running under Node."""

import datetime
import json
import pathlib
import shutil
import subprocess
from collections.abc import Mapping, Sequence
from typing import Any

import attrs
import numpy as np
import pytest

from cim_weighting import history, production

HARNESS = pathlib.Path(__file__).with_name("run_cim.mjs")
EPOCH = datetime.datetime(2024, 1, 1, tzinfo=datetime.UTC)


def run_js(
    repo_root: pathlib.Path,
    chord_names: Sequence[str],
    cases: Sequence[Mapping[str, Any]],
) -> Sequence[Any]:
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    result = subprocess.run(
        [node, str(HARNESS), str(repo_root / "js" / "cim.js")],
        input=json.dumps({"chords": list(chord_names), "cases": list(cases)}),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(result.stdout)


def matrix_to_json(
    matrix: history.IntArray, chord_names: Sequence[str], sparse: bool
) -> Mapping[str, Mapping[str, int]]:
    """Express a matrix the way the app stores it.

    The app only creates entries as answers are recorded, so stored matrices
    are sparse; merged ones have every entry.
    """
    n_chords = matrix.shape[0]
    return {
        chord_names[i]: {
            chord_names[j]: int(matrix[i, j])
            for j in range(n_chords)
            if matrix[i, j] or not sparse
        }
        for i in range(n_chords)
        if matrix[i].any() or not sparse
    }


def random_matrix(rng: np.random.Generator, n_chords: int) -> history.IntArray:
    """A confusion matrix with a random amount of data and of errors."""
    scale = rng.choice([0.3, 2.0, 10.0, 60.0])
    error_rate = rng.choice([0.0, 0.05, 0.3, 0.8])
    presented = rng.poisson(scale * rng.uniform(0.0, 2.0, size=n_chords))
    matrix = np.zeros((n_chords, n_chords), dtype=np.int64)
    for i, count in enumerate(presented):
        probabilities = np.full(n_chords, error_rate / max(n_chords - 1, 1))
        probabilities[i] = 1.0 - error_rate if n_chords > 1 else 1.0
        matrix[i] = rng.multinomial(count, probabilities / probabilities.sum())
    return matrix


@attrs.frozen
class CalculateCase:
    matrix: history.IntArray = attrs.field(eq=False)
    args: tuple[float, ...]

    def to_json(self, chord_names: Sequence[str]) -> Mapping[str, Any]:
        return {
            "kind": "calculate",
            "matrix": matrix_to_json(self.matrix, chord_names, sparse=False),
            "args": list(self.args),
        }

    def expected(self) -> history.FloatArray:
        return production.calculate_coefficients(self.matrix, *self.args)


@attrs.frozen
class CurrentCase:
    sessions: tuple[history.Session, ...]
    n_chords: int
    target_number: int
    now: datetime.datetime

    def to_json(self, chord_names: Sequence[str]) -> Mapping[str, Any]:
        return {
            "kind": "current",
            "now": self.now.timestamp(),
            "target_number": self.target_number,
            "level": chord_names[self.n_chords - 1],
            "sessions": [
                {
                    "start_time": s.start_time.timestamp(),
                    "identifications": s.identifications,
                    "confusion_matrix": matrix_to_json(
                        s.confusion, chord_names, sparse=True
                    ),
                }
                for s in self.sessions
            ],
        }

    def expected(self) -> history.FloatArray:
        return production.current_coefficients(
            self.sessions, self.n_chords, self.target_number, self.now
        )


def calculate_cases(n_chord_names: int) -> Sequence[CalculateCase]:
    rng = np.random.default_rng(20231)
    arg_choices: Sequence[tuple[float, ...]] = (
        (),
        (5.0, 0.5),
        (5.0, 0.0, 5),
        (3.0, 3.0, 1),
        (1.0, 1.0, 20),
    )
    return tuple(
        CalculateCase(
            matrix=random_matrix(rng, int(rng.integers(1, n_chord_names + 1))),
            args=arg_choices[i % len(arg_choices)],
        )
        for i in range(400)
    )


def current_cases(n_chord_names: int) -> Sequence[CurrentCase]:
    rng = np.random.default_rng(20232)
    cases = []
    for _ in range(200):
        n_chords = int(rng.integers(1, n_chord_names + 1))
        n_sessions = int(rng.choice([0, 1, 1, 2, 3, 10, 40]))
        # Spread over a few weeks so that the one-week window cuts through
        # the middle of some histories, with a mix of complete and abandoned
        # sessions.
        offsets = np.sort(rng.uniform(0.0, rng.choice([2.0, 10.0, 30.0]), n_sessions))
        sessions = tuple(
            history.Session(
                start_time=EPOCH + datetime.timedelta(days=float(offset)),
                confusion=random_matrix(rng, n_chords),
            )
            for offset in offsets
        )
        last = sessions[-1].start_time if sessions else EPOCH
        cases.append(
            CurrentCase(
                sessions=sessions,
                n_chords=n_chords,
                target_number=int(rng.choice([5, 25, 30, 200])),
                now=last + datetime.timedelta(days=float(rng.choice([0.01, 3, 8]))),
            )
        )
    return tuple(cases)


@pytest.mark.parametrize("make_cases", [calculate_cases, current_cases])
def test_port_matches_javascript(
    make_cases: Any, repo_root: pathlib.Path, chord_names: Sequence[str]
) -> None:
    cases = make_cases(len(chord_names))
    results = run_js(repo_root, chord_names, [c.to_json(chord_names) for c in cases])

    assert len(results) == len(cases)
    for case, js_result in zip(cases, results, strict=True):
        np.testing.assert_allclose(
            case.expected(), js_result, rtol=1e-9, atol=1e-12, err_msg=repr(case)
        )


def test_cases_exercise_floors_and_thresholds(chord_names: Sequence[str]) -> None:
    """Guard against the random cases degenerating into only easy ones."""
    cases = [c for c in calculate_cases(len(chord_names)) if c.args == ()]
    results = [c.expected() for c in cases]
    n_chords = [len(r) for r in results]

    at_floor = sum(
        bool(np.isclose(r[:-1], 1 / (10 + n)).any())
        for r, n in zip(results, n_chords, strict=True)
    )
    above_floor = sum(
        bool((r[:-1] > 1 / (10 + n) + 1e-6).any())
        for r, n in zip(results, n_chords, strict=True)
    )
    below_threshold = sum(bool((c.matrix.sum(axis=1) < 5).any()) for c in cases)
    assert min(at_floor, above_floor, below_threshold) >= 15


@pytest.mark.parametrize(
    "weights",
    [(1.0,), (0.2, 0.3, 0.5), (0.0, 1.0), (0.25, 0.25, 0.25, 0.25)],
)
def test_draw_matches_javascript(
    weights: tuple[float, ...], repo_root: pathlib.Path, chord_names: Sequence[str]
) -> None:
    uniforms = [0.0, 0.1, 0.2, 0.25, 0.5, 0.75, 0.999]
    results = run_js(
        repo_root,
        chord_names,
        [{"kind": "draw", "weights": list(weights), "random": u} for u in uniforms],
    )
    assert results == [production.draw(np.array(weights), u) for u in uniforms]
