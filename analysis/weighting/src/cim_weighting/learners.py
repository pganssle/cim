"""Simulated learners.

A learner answers trials and changes as a result of them. Learners are
immutable: ``after_trial`` returns the learner as it is after the trial.

None of these models has been fitted to children. Each encodes assumptions
about how identification is learned, stated in its docstring, and what a
simulation says about a scheduler is conditional on them.
"""

from typing import Protocol, Self

import attrs
import numpy as np

from . import history


class Learner(Protocol):
    def response_probabilities(
        self, presented: int, n_chords: int, previous: int | None
    ) -> history.FloatArray:
        """Probability of each of the ``n_chords`` answers to ``presented``.

        ``previous`` is the chord played on the preceding trial of the same
        session, or ``None`` on the first trial.
        """
        ...

    def after_trial(
        self,
        trial: history.Trial,
        n_chords: int,
        previous: int | None,
        weight: float = 1.0,
    ) -> Self:
        """The learner after answering ``trial`` and seeing the right answer.

        ``weight`` scales how much is learned from the trial.
        """
        ...


def accuracy(learner: Learner, n_chords: int) -> history.FloatArray:
    """Probability of answering each chord correctly with no cue from the
    previous trial: what the learner knows, as opposed to what a session's
    score shows."""
    return np.array(
        [
            learner.response_probabilities(chord, n_chords, None)[chord]
            for chord in range(n_chords)
        ]
    )


def _read_only(array: history.FloatArray) -> history.FloatArray:
    out = np.array(array, dtype=np.float64)
    out.setflags(write=False)
    return out


@attrs.frozen(eq=False)
class StaticLearner:
    """A learner with fixed confusion probabilities that never learns.

    ``confusion[i, j]`` is the probability of answering ``j`` when ``i`` is
    played at the level where every chord is active; at lower levels the row
    is renormalized over the active chords. Because nothing the scheduler
    does changes this learner, any movement in the weights is produced by
    the estimation alone.
    """

    confusion: history.FloatArray = attrs.field(converter=_read_only)

    @classmethod
    def from_error_rates(
        cls,
        error_rates: history.FloatArray,
        similarity: history.FloatArray | None = None,
    ) -> Self:
        """Chord ``i`` is answered wrongly with probability ``error_rates[i]``.

        Wrong answers are spread over the other chords evenly, or in
        proportion to ``similarity`` if given.
        """
        error_rates = np.asarray(error_rates, dtype=np.float64)
        n_chords = len(error_rates)
        spread = (
            np.ones((n_chords, n_chords))
            if similarity is None
            else np.array(similarity, dtype=np.float64)
        )
        np.fill_diagonal(spread, 0.0)
        row_sums = spread.sum(axis=1, keepdims=True)
        spread = np.divide(
            spread, row_sums, out=np.zeros_like(spread), where=row_sums > 0
        )
        confusion = spread * error_rates[:, None]
        np.fill_diagonal(confusion, 1.0 - confusion.sum(axis=1))
        return cls(confusion=confusion)

    def response_probabilities(
        self, presented: int, n_chords: int, previous: int | None
    ) -> history.FloatArray:
        row = self.confusion[presented, :n_chords]
        return row / row.sum()

    def after_trial(
        self,
        trial: history.Trial,
        n_chords: int,
        previous: int | None,
        weight: float = 1.0,
    ) -> Self:
        return self


@attrs.frozen
class StrengthParameters:
    """Constants of :class:`StrengthLearner`. All are assumptions.

    ``learning_rate``
        Fraction of the remaining distance to full strength gained each time
        a chord is played with feedback.
    ``discrimination_rate``
        How fast the learner comes to tell a chord from the ones it is
        currently confused with (see :class:`StrengthLearner`).
    ``contrast_rate``
        Extra discrimination learned between a chord and the different chord
        played just before it. Zero means hearing two confusable chords back
        to back teaches nothing beyond hearing them separately.
    ``forgetting_rate``, ``consolidation_trials``
        Each trial on which a chord is not played multiplies its strength by
        ``1 - forgetting_rate / (1 + n / consolidation_trials)``, where ``n``
        is how many times it has been played: chords that have been
        practised more are forgotten more slowly.
    ``initial_strength``
        Strength of a chord that has just been introduced.
    ``capture``
        Exponent applied to a rival chord's strength when computing how much
        it attracts wrong answers. With 1, a well-established chord attracts
        more of them than a weak one; with 0, strength plays no part.
    ``lapse_rate``
        Probability of answering at random regardless of knowledge.
    """

    learning_rate: float = 0.1
    discrimination_rate: float = 0.1
    contrast_rate: float = 0.0
    forgetting_rate: float = 0.005
    consolidation_trials: float = 10.0
    initial_strength: float = 0.2
    capture: float = 1.0
    lapse_rate: float = 0.02


@attrs.frozen(eq=False)
class StrengthLearner:
    """A learner whose knowledge grows with practice and fades without it.

    Each chord has a *strength* in [0, 1]: the probability that hearing it
    brings its colour to mind at all. Each pair of chords has a
    *discrimination* ``d >= 0`` that reduces their confusability from its
    starting value ``similarity[i, j]`` to ``similarity[i, j] * exp(-d)``.

    When chord ``i`` is played:

    * with probability ``strength[i]`` it is recognised, and the answer is
      drawn in proportion to 1 for ``i`` and
      ``confusability[i, j] * strength[j] ** capture`` for each other active
      chord ``j`` (a similarity-choice rule);
    * otherwise the answer is a guess, drawn in proportion to
      ``similarity[i, j] * strength[j] ** capture`` over all active chords
      including ``i`` itself;
    * either way, with probability ``lapse_rate`` the answer is replaced by
      a uniformly random one.

    After feedback, the strength of ``i`` moves towards 1 and the
    discrimination between ``i`` and each rival ``j`` grows in proportion to
    the probability that ``j`` was chosen in the recognised case, so
    practice helps most where confusion is greatest and the last few percent
    are slow. The strengths of the other active chords decay.

    Consequences worth knowing when reading results: a newly added chord is
    mostly called by the name of an established similar chord, not the
    reverse; playing the established chord of a confused pair does little for
    the pair unless ``contrast_rate`` is positive; and a chord that is rarely
    played loses strength, faster if it was learned recently.
    """

    similarity: history.FloatArray = attrs.field(converter=_read_only)
    parameters: StrengthParameters
    strength: history.FloatArray = attrs.field(converter=_read_only)
    exposures: history.FloatArray = attrs.field(converter=_read_only)
    discrimination: history.FloatArray = attrs.field(converter=_read_only)

    @classmethod
    def create(
        cls,
        similarity: history.FloatArray,
        parameters: StrengthParameters = StrengthParameters(),
        known_chords: int = 0,
        known_discrimination: float = 4.0,
        known_exposures: float = 500.0,
    ) -> Self:
        """A learner who has already mastered the first ``known_chords``."""
        n_chords = len(similarity)
        known = np.arange(n_chords) < known_chords
        both_known = known[:, None] & known[None, :]
        return cls(
            similarity=similarity,
            parameters=parameters,
            strength=np.where(known, 1.0, parameters.initial_strength),
            exposures=np.where(known, known_exposures, 0.0),
            discrimination=np.where(both_known, known_discrimination, 0.0),
        )

    def _recognised(self, presented: int, n_chords: int) -> history.FloatArray:
        pull = self.strength[:n_chords] ** self.parameters.capture
        values = (
            self.similarity[presented, :n_chords]
            * np.exp(-self.discrimination[presented, :n_chords])
            * pull
        )
        values[presented] = 1.0
        return values / values.sum()

    def response_probabilities(
        self, presented: int, n_chords: int, previous: int | None
    ) -> history.FloatArray:
        pull = self.strength[:n_chords] ** self.parameters.capture
        guess = self.similarity[presented, :n_chords] * pull
        guess = guess / guess.sum()
        strength = self.strength[presented]
        knowing = strength * self._recognised(presented, n_chords) + (1 - strength) * guess
        lapse = self.parameters.lapse_rate
        return (1 - lapse) * knowing + lapse / n_chords

    def after_trial(
        self,
        trial: history.Trial,
        n_chords: int,
        previous: int | None,
        weight: float = 1.0,
    ) -> Self:
        p = self.parameters
        presented = trial.presented

        gain = p.discrimination_rate * self._recognised(presented, n_chords)
        gain[presented] = 0.0
        if previous is not None and previous != presented:
            gain[previous] += (
                p.contrast_rate
                * self.similarity[presented, previous]
                * np.exp(-self.discrimination[presented, previous])
            )
        discrimination = self.discrimination.copy()
        discrimination[presented, :n_chords] += weight * gain
        discrimination[:n_chords, presented] += weight * gain

        decay = 1.0 - p.forgetting_rate / (
            1.0 + self.exposures[:n_chords] / p.consolidation_trials
        )
        strength = self.strength.copy()
        old = strength[presented]
        strength[:n_chords] *= decay
        strength[presented] = old + weight * p.learning_rate * (1.0 - old)

        exposures = self.exposures.copy()
        exposures[presented] += weight

        return attrs.evolve(
            self, strength=strength, exposures=exposures, discrimination=discrimination
        )


@attrs.frozen
class RepeatCueLearner:
    """Wraps a learner so that immediate repeats are easy and teach little.

    When the chord played is the same as on the previous trial, the answer
    shown as feedback for that trial is still in mind: the learner gives it
    with probability ``cue_accuracy`` whatever it knows about the chord, and
    learns only ``learning_fraction`` of what it would from an ordinary
    trial.
    """

    inner: Learner
    cue_accuracy: float = 0.95
    learning_fraction: float = 0.2

    def response_probabilities(
        self, presented: int, n_chords: int, previous: int | None
    ) -> history.FloatArray:
        probabilities = self.inner.response_probabilities(presented, n_chords, previous)
        if previous != presented:
            return probabilities
        cued = (1.0 - self.cue_accuracy) * probabilities
        cued[presented] += self.cue_accuracy
        return cued

    def after_trial(
        self,
        trial: history.Trial,
        n_chords: int,
        previous: int | None,
        weight: float = 1.0,
    ) -> Self:
        if previous == trial.presented:
            weight = weight * self.learning_fraction
        return attrs.evolve(
            self, inner=self.inner.after_trial(trial, n_chords, previous, weight)
        )
