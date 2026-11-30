from collections.abc import Sequence

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st

from cim_weighting import chords, history, learners

from . import strategies

N_CHORDS = 6


def similarity() -> history.FloatArray:
    return chords.pitch_similarity(chords.load_chords()[:N_CHORDS])


def novice(**parameters: float) -> learners.StrengthLearner:
    return learners.StrengthLearner.create(
        similarity(), learners.StrengthParameters(**parameters)
    )


def practise(
    learner: learners.Learner, presented: Sequence[int], n_chords: int = N_CHORDS
) -> learners.Learner:
    previous: int | None = None
    for chord in presented:
        trial = history.Trial(presented=chord, chosen=chord)
        learner = learner.after_trial(trial, n_chords, previous)
        previous = chord
    return learner


LEARNERS = (
    learners.StaticLearner.from_error_rates(np.linspace(0.0, 0.5, N_CHORDS)),
    learners.StaticLearner.from_error_rates(
        np.full(N_CHORDS, 0.2), similarity=similarity()
    ),
    novice(),
    novice(contrast_rate=0.5, capture=0.0),
    learners.StrengthLearner.create(similarity(), known_chords=4),
    learners.RepeatCueLearner(novice()),
)


@pytest.mark.parametrize("learner", LEARNERS, ids=lambda x: type(x).__name__)
@given(
    trials=strategies.trial_sequences(N_CHORDS),
    presented=st.integers(0, N_CHORDS - 1),
    previous=st.none() | st.integers(0, N_CHORDS - 1),
    n_chords=st.integers(1, N_CHORDS),
)
def test_responses_are_a_distribution_over_active_chords(
    learner: learners.Learner,
    trials: Sequence[history.Trial],
    presented: int,
    previous: int | None,
    n_chords: int,
) -> None:
    before: int | None = None
    for trial in trials:
        learner = learner.after_trial(trial, N_CHORDS, before)
        before = trial.presented
    presented = presented % n_chords
    previous = None if previous is None else previous % n_chords

    probabilities = learner.response_probabilities(presented, n_chords, previous)

    assert probabilities.shape == (n_chords,)
    assert (probabilities >= 0).all()
    assert probabilities.sum() == pytest.approx(1.0)


def test_static_learner_has_the_requested_error_rates() -> None:
    rates = np.array([0.0, 0.1, 0.5])
    learner = learners.StaticLearner.from_error_rates(rates)
    np.testing.assert_allclose(learners.accuracy(learner, 3), 1 - rates)
    np.testing.assert_allclose(
        learner.response_probabilities(2, 3, None), [0.25, 0.25, 0.5]
    )


def test_static_learner_spreads_errors_by_similarity() -> None:
    spread = np.array([[1.0, 0.3, 0.1], [0.3, 1.0, 0.0], [0.1, 0.0, 1.0]])
    learner = learners.StaticLearner.from_error_rates(np.full(3, 0.4), spread)
    np.testing.assert_allclose(
        learner.response_probabilities(0, 3, None), [0.6, 0.3, 0.1]
    )
    np.testing.assert_allclose(
        learner.response_probabilities(1, 3, None), [0.4, 0.6, 0.0]
    )


def test_static_learner_renormalizes_at_lower_levels() -> None:
    learner = learners.StaticLearner.from_error_rates(np.full(3, 0.4))
    np.testing.assert_allclose(
        learner.response_probabilities(0, 2, None), [0.75, 0.25]
    )
    np.testing.assert_allclose(learner.response_probabilities(0, 1, None), [1.0])


def test_static_learner_does_not_learn() -> None:
    learner = LEARNERS[0]
    assert practise(learner, [0, 1, 2, 2]) is learner


def test_single_chord_static_learner() -> None:
    learner = learners.StaticLearner.from_error_rates(np.array([0.0]))
    np.testing.assert_allclose(learner.response_probabilities(0, 1, None), [1.0])


def test_practice_improves_the_practised_chord() -> None:
    learner = novice()
    trained = practise(learner, [0, 1] * 100, n_chords=2)

    before = learners.accuracy(learner, 2)
    after = learners.accuracy(trained, 2)
    assert (after > before + 0.2).all()
    assert (after > 0.9).all()


def test_accuracy_is_limited_by_the_lapse_rate() -> None:
    trained = practise(novice(lapse_rate=0.1), [0, 1] * 500, n_chords=2)
    assert learners.accuracy(trained, 2).max() <= 0.95 + 1e-9


def test_unpractised_chords_are_forgotten_faster_when_new() -> None:
    barely = practise(novice(), [0, 1] * 15, n_chords=2)
    well = practise(novice(), [0, 1] * 300, n_chords=2)

    def loss(learner: learners.Learner) -> float:
        neglected = practise(learner, [1] * 200, n_chords=2)
        return float(
            learners.accuracy(learner, 2)[0] - learners.accuracy(neglected, 2)[0]
        )

    assert loss(barely) > loss(well) > 0


def test_no_forgetting_when_rate_is_zero() -> None:
    learner = practise(novice(forgetting_rate=0.0), [0, 1] * 20, n_chords=2)
    neglected = practise(learner, [1] * 100, n_chords=2)
    assert neglected.strength[0] == pytest.approx(learner.strength[0])


def test_new_chord_is_mistaken_for_the_established_one() -> None:
    # Red is established; yellow has just been introduced.
    learner = learners.StrengthLearner.create(similarity(), known_chords=1)
    red_as_yellow = learner.response_probabilities(0, 2, None)[1]
    yellow_as_red = learner.response_probabilities(1, 2, None)[0]
    assert yellow_as_red > 3 * red_as_yellow


def test_capture_makes_stronger_rivals_attract_more_errors() -> None:
    weak_rival = novice(capture=1.0)
    strong_rival = practise(weak_rival, [1] * 30, n_chords=2)
    no_capture = practise(novice(capture=0.0), [1] * 30, n_chords=2)

    assert (
        strong_rival.response_probabilities(0, 2, None)[1]
        > weak_rival.response_probabilities(0, 2, None)[1]
    )
    assert no_capture.response_probabilities(0, 2, None)[1] <= (
        novice(capture=0.0).response_probabilities(0, 2, None)[1]
    )


def test_contrast_teaches_more_when_confusable_chords_alternate() -> None:
    alternating = [0, 1] * 20
    blocked = [0] * 20 + [1] * 20

    def discrimination(contrast_rate: float, order: Sequence[int]) -> float:
        learner = practise(
            novice(contrast_rate=contrast_rate, forgetting_rate=0.0), order, n_chords=2
        )
        return float(learner.discrimination[0, 1])

    assert discrimination(0.5, alternating) > discrimination(0.0, alternating)
    assert discrimination(0.5, alternating) > discrimination(0.5, blocked)


def test_known_chords_start_mastered() -> None:
    learner = learners.StrengthLearner.create(similarity(), known_chords=4)
    assert (learners.accuracy(learner, 4) > 0.95).all()
    assert learners.accuracy(learner, 5)[4] < 0.6


def test_inactive_chords_are_untouched() -> None:
    trained = practise(novice(), [0, 1] * 50, n_chords=2)
    np.testing.assert_allclose(trained.strength[2:], novice().strength[2:])
    assert trained.discrimination[2:, :].sum() == 0


def test_repeats_are_answered_from_the_cue() -> None:
    learner = learners.RepeatCueLearner(novice(), cue_accuracy=0.9)
    fresh = learner.response_probabilities(1, 2, None)
    after_other = learner.response_probabilities(1, 2, 0)
    repeated = learner.response_probabilities(1, 2, 1)

    np.testing.assert_allclose(after_other, fresh)
    assert repeated[1] == pytest.approx(0.9 + 0.1 * fresh[1])
    assert learners.accuracy(learner, 2)[1] == pytest.approx(fresh[1])


@pytest.mark.parametrize("learning_fraction", [0.0, 0.25, 1.0])
def test_repeats_teach_a_fraction(learning_fraction: float) -> None:
    learner = learners.RepeatCueLearner(novice(), learning_fraction=learning_fraction)
    trial = history.Trial(presented=0, chosen=0)

    first = learner.after_trial(trial, 2, None)
    repeated = first.after_trial(trial, 2, 0)

    full_gain = 0.1 * (1 - first.inner.strength[0])
    assert repeated.inner.strength[0] - first.inner.strength[0] == pytest.approx(
        learning_fraction * full_gain
    )
