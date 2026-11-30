"""The chord list, read from the same YAML file the app is built from."""

import pathlib
import re
from collections.abc import Sequence

import attrs
import numpy as np
import numpy.typing as npt
import yaml

_NOTE_RE = re.compile(r"^([A-G])([#b]?)(-?\d+)$")
_SEMITONES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_ACCIDENTALS = {"": 0, "#": 1, "b": -1}


@attrs.frozen
class Chord:
    name: str
    display: str
    notes: tuple[str, ...]

    @property
    def midi_notes(self) -> tuple[int, ...]:
        return tuple(sorted(note_to_midi(note) for note in self.notes))


def note_to_midi(note: str) -> int:
    """Convert scientific pitch notation (e.g. ``"Bb3"``) to a MIDI number."""
    match = _NOTE_RE.match(note)
    if match is None:
        raise ValueError(f"Not a note name: {note!r}")
    letter, accidental, octave = match.groups()
    return 12 * (int(octave) + 1) + _SEMITONES[letter] + _ACCIDENTALS[accidental]


def default_chords_path() -> pathlib.Path:
    """Location of ``_data/chords.yml`` when run from a checkout of the repo."""
    return pathlib.Path(__file__).resolve().parents[4] / "_data" / "chords.yml"


def load_chords(path: pathlib.Path | None = None) -> tuple[Chord, ...]:
    """Load the chords in the order the app introduces them."""
    path = default_chords_path() if path is None else path
    with path.open(encoding="utf-8") as f:
        entries = yaml.safe_load(f)
    return tuple(
        Chord(name=e["name"], display=e["display"], notes=tuple(e["notes"]))
        for e in entries
    )


def pitch_similarity(
    chords: Sequence[Chord], scale: float = 1.5
) -> npt.NDArray[np.float64]:
    """A guess at how confusable each pair of chords is, from pitch height.

    The similarity of two chords is ``exp(-d / scale)``, where ``d`` is the
    mean distance in semitones between their notes, paired lowest to lowest
    and so on. The diagonal is 1. This is an assumption used to give the
    simulated learners a plausible structure of confusions (neighbouring
    voicings are confused, distant ones are not), not a measured quantity.
    """
    notes = np.array([chord.midi_notes for chord in chords], dtype=np.float64)
    distance = np.abs(notes[:, None, :] - notes[None, :, :]).mean(axis=2)
    return np.exp(-distance / scale)
