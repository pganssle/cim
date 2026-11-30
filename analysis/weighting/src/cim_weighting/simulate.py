"""Run a scheduler against a simulated learner, session by session."""

import datetime
from collections.abc import Callable, Sequence

import attrs
import numpy as np

from . import history, learners, schedulers

type Progression = Callable[[Sequence[history.Session]], bool]
"""Given the sessions played at the current level, whether to move on."""


def never_advance(level_history: Sequence[history.Session]) -> bool:
    return False


def accuracy_criterion(threshold: float = 0.95, sessions: int = 8) -> Progression:
    """Move on once each of the last ``sessions`` sessions at the level
    scored at least ``threshold``.

    This is the score a parent sees, so it includes whatever help the
    learner got from repeated chords.
    """

    def should_advance(level_history: Sequence[history.Session]) -> bool:
        if len(level_history) < sessions:
            return False
        return all(
            s.correct >= threshold * s.identifications
            for s in level_history[-sessions:]
        )

    return should_advance


@attrs.frozen
class Settings:
    """How training is organised.

    The defaults follow the app (25 identifications per session) and the
    Eguchi method's several short sessions a day. Training starts with
    ``start_chords`` chords and a chord is added whenever ``progression``
    says so, up to ``max_chords``. The run ends after ``n_sessions``, or
    earlier if ``progression`` is satisfied at ``max_chords``.
    """

    n_sessions: int
    start_chords: int
    max_chords: int
    progression: Progression = never_advance
    target_number: int = 25
    sessions_per_day: int = 4
    start: datetime.datetime = datetime.datetime(2024, 1, 1, 8, tzinfo=datetime.UTC)
    waking_day: datetime.timedelta = datetime.timedelta(hours=12)

    def session_start(self, index: int) -> datetime.datetime:
        day, slot = divmod(index, self.sessions_per_day)
        return (
            self.start
            + datetime.timedelta(days=day)
            + slot * self.waking_day / self.sessions_per_day
        )


@attrs.frozen(eq=False)
class SessionRecord:
    """One simulated session.

    ``weights`` are the scheduler's weights at the start of the session,
    before any within-session adjustment. ``accuracy`` is the learner's
    probability of answering each active chord correctly, without cues, once
    the session is over.
    """

    session: history.Session
    weights: history.FloatArray
    accuracy: history.FloatArray


@attrs.frozen(eq=False)
class Run:
    scheduler: str
    records: tuple[SessionRecord, ...]
    finished: bool
    learner: learners.Learner

    @property
    def sessions(self) -> tuple[history.Session, ...]:
        return tuple(record.session for record in self.records)


def run(
    scheduler: schedulers.Scheduler,
    learner: learners.Learner,
    settings: Settings,
    rng: np.random.Generator,
) -> Run:
    records: list[SessionRecord] = []
    n_chords = settings.start_chords
    level_history: list[history.Session] = []
    finished = False

    for index in range(settings.n_sessions):
        now = settings.session_start(index)
        context = schedulers.Context(
            history=tuple(record.session for record in records),
            n_chords=n_chords,
            target_number=settings.target_number,
            now=now,
        )
        weights = scheduler.session_weights(context)

        trials: list[history.Trial] = []
        previous: int | None = None
        for _ in range(settings.target_number):
            trial_weights = scheduler.trial_adjustment(
                weights, trials, settings.target_number
            )
            presented = _choose(rng, trial_weights)
            chosen = _choose(
                rng, learner.response_probabilities(presented, n_chords, previous)
            )
            trial = history.Trial(presented=presented, chosen=chosen)
            learner = learner.after_trial(trial, n_chords, previous)
            trials.append(trial)
            previous = presented

        session = history.Session.from_trials(now, n_chords, trials)
        records.append(
            SessionRecord(
                session=session,
                weights=weights,
                accuracy=learners.accuracy(learner, n_chords),
            )
        )
        level_history.append(session)

        if settings.progression(level_history):
            if n_chords == settings.max_chords:
                finished = True
                break
            n_chords += 1
            level_history = []

    return Run(
        scheduler=scheduler.name,
        records=tuple(records),
        finished=finished,
        learner=learner,
    )


def _choose(rng: np.random.Generator, probabilities: history.FloatArray) -> int:
    # A plain loop is several times faster than numpy for this few entries,
    # and this is the innermost operation of every simulation.
    values = probabilities.tolist()
    target = rng.random() * sum(values)
    cumulative = 0.0
    for index, value in enumerate(values):
        cumulative += value
        if target < cumulative:
            return index
    return len(values) - 1


def replicate(
    scheduler: schedulers.Scheduler,
    learner: learners.Learner,
    settings: Settings,
    seeds: Sequence[int],
) -> tuple[Run, ...]:
    """Independent runs, one per seed. The same seed gives the same run."""
    return tuple(
        run(scheduler, learner, settings, np.random.default_rng(seed))
        for seed in seeds
    )
