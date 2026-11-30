import pathlib

import numpy as np
import pytest
import yaml

from cim_weighting import chords


@pytest.mark.parametrize(
    "note, midi",
    [("C4", 60), ("A4", 69), ("B3", 59), ("C#4", 61), ("Bb3", 58), ("Eb4", 63), ("C-1", 0)],
)
def test_note_to_midi(note: str, midi: int) -> None:
    assert chords.note_to_midi(note) == midi


@pytest.mark.parametrize("note", ["", "H4", "C", "4C", "C##4"])
def test_note_to_midi_rejects_other_strings(note: str) -> None:
    with pytest.raises(ValueError):
        chords.note_to_midi(note)


def test_load_chords_reads_the_apps_chord_list(repo_root: pathlib.Path) -> None:
    loaded = chords.load_chords()
    entries = yaml.safe_load((repo_root / "_data" / "chords.yml").read_text("utf-8"))

    assert [c.name for c in loaded] == [e["name"] for e in entries]
    assert loaded[0] == chords.Chord(name="red", display="Red", notes=("C4", "E4", "G4"))
    assert loaded[0].midi_notes == (60, 64, 67)
    assert chords.load_chords(repo_root / "_data" / "chords.yml") == loaded


def test_pitch_similarity() -> None:
    loaded = chords.load_chords()
    similarity = chords.pitch_similarity(loaded)

    assert similarity.shape == (len(loaded), len(loaded))
    np.testing.assert_allclose(similarity, similarity.T)
    np.testing.assert_allclose(np.diag(similarity), 1.0)
    assert ((similarity > 0) & (similarity <= 1)).all()
    # Red (C E G) is one semitone per note from yellow (C F A) on average,
    # and much further from brown (G C E an octave up).
    assert similarity[0, 1] == pytest.approx(np.exp(-1 / 1.5))
    assert similarity[0, 1] > similarity[0, 8]
    assert chords.pitch_similarity(loaded, scale=3.0)[0, 1] > similarity[0, 1]
