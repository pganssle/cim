import pathlib

import pytest

from cim_weighting import chords

REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]


@pytest.fixture(scope="session")
def repo_root() -> pathlib.Path:
    return REPO_ROOT


@pytest.fixture(scope="session")
def chord_names() -> tuple[str, ...]:
    return tuple(chord.name for chord in chords.load_chords())
