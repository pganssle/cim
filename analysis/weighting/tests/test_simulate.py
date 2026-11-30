import datetime
from collections.abc import Sequence

import numpy as np
import pytest

from cim_weighting import history, learners, metrics, schedulers, simulate

STATIC = learners.StaticLearner.from_error_rates(np.array([0.1, 0.2, 0.3, 0.2]))
PERFECT = learners.StaticLearner.from_error_rates(np.zeros(4))


def settings(**overrides: object) -> simulate.Settings:
    values: dict[str, object] = dict(n_sessions=6, start_chords=3, max_chords=3)
    values.update(overrides)
    return simulate.Settings(**values)  # type: ignore[arg-type]


def presented(run: simulate.Run) -> Sequence[int]:
    return [t.presented for s in run.sessions for t in s.trials]


@pytest.mark.parametrize(
    "scheduler",
    [
        schedulers.production_scheduler(),
        schedulers.rate_scheduler(trial_adjustment=schedulers.streak_penalty(0.3)),
    ],
    ids=lambda s: s.name,
)
def test_runs_are_reproducible_from_the_seed(scheduler: schedulers.Scheduler) -> None:
    first, again = simulate.replicate(scheduler, STATIC, settings(), [7, 7])
    (other,) = simulate.replicate(scheduler, STATIC, settings(), [8])

    assert first.sessions[-1].trials == again.sessions[-1].trials
    assert presented(first) == presented(again)
    assert presented(first) != presented(other)


def test_sessions_have_the_target_number_of_trials() -> None:
    run = simulate.run(
        schedulers.uniform(),
        STATIC,
        settings(target_number=17, n_sessions=4),
        np.random.default_rng(0),
    )

    assert len(run.records) == 4
    assert not run.finished
    assert run.scheduler == "uniform"
    for record in run.records:
        assert record.session.identifications == 17
        assert record.session.n_chords == 3
        assert record.weights.shape == record.accuracy.shape == (3,)
        np.testing.assert_allclose(record.accuracy, [0.9, 0.8, 0.7], atol=0.08)


def test_session_times_follow_the_daily_schedule() -> None:
    run = simulate.run(
        schedulers.uniform(),
        STATIC,
        settings(sessions_per_day=3, n_sessions=7),
        np.random.default_rng(0),
    )
    starts = [s.start_time for s in run.sessions]
    first = starts[0]

    assert starts[1] - first == datetime.timedelta(hours=4)
    assert starts[3] - first == datetime.timedelta(days=1)
    assert starts[6] - first == datetime.timedelta(days=2)
    assert first.tzinfo is not None


def test_scheduler_sees_the_history_so_far() -> None:
    seen: list[schedulers.Context] = []

    def weights(context: schedulers.Context) -> history.FloatArray:
        seen.append(context)
        return schedulers.uniform_weights(context)

    run = simulate.run(
        schedulers.Scheduler(name="spy", session_weights=weights),
        STATIC,
        settings(n_sessions=3),
        np.random.default_rng(0),
    )

    assert [len(c.history) for c in seen] == [0, 1, 2]
    assert seen[2].history == run.sessions[:2]
    assert seen[2].now == run.sessions[2].start_time
    assert seen[0].target_number == 25


def test_trial_adjustment_is_applied_within_the_session() -> None:
    scheduler = schedulers.Scheduler(
        name="no repeats",
        session_weights=schedulers.uniform_weights,
        trial_adjustment=schedulers.streak_penalty(0.0),
    )
    run = simulate.run(scheduler, STATIC, settings(), np.random.default_rng(0))
    assert metrics.longest_run(run) == 1


def test_learner_changes_over_the_run() -> None:
    from cim_weighting import chords

    similarity = chords.pitch_similarity(chords.load_chords()[:3])
    learner = learners.StrengthLearner.create(similarity)
    run = simulate.run(
        schedulers.uniform(), learner, settings(n_sessions=20), np.random.default_rng(0)
    )
    assert run.records[-1].accuracy.min() > run.records[0].accuracy.max()
    assert run.learner is not learner


def test_chords_are_added_when_the_criterion_is_met() -> None:
    progression = simulate.accuracy_criterion(threshold=1.0, sessions=2)
    run = simulate.run(
        schedulers.production_scheduler(),
        PERFECT,
        settings(n_sessions=20, start_chords=2, max_chords=4, progression=progression),
        np.random.default_rng(0),
    )

    assert [s.n_chords for s in run.sessions] == [2, 2, 3, 3, 4, 4]
    assert run.finished
    assert metrics.sessions_to_reach(run, 3) == 2
    assert metrics.sessions_to_reach(run, 4) == 4
    assert metrics.sessions_to_finish(run) == 6
    # The first session at a new level has no history at that level.
    np.testing.assert_allclose(run.records[4].weights, 0.25)


def test_criterion_requires_every_recent_session_to_pass() -> None:
    criterion = simulate.accuracy_criterion(threshold=0.9, sessions=2)

    def session(correct: int) -> history.Session:
        return history.Session(
            start_time=simulate.Settings(1, 1, 1).start,
            confusion=np.array([[correct, 10 - correct], [0, 0]]),
        )

    assert not criterion([session(10)])
    assert criterion([session(5), session(9), session(10)])
    assert not criterion([session(10), session(8), session(10)])
    assert not simulate.never_advance([session(10)] * 5)


def test_unfinished_run_reports_no_finish() -> None:
    run = simulate.run(
        schedulers.uniform(),
        STATIC,
        settings(
            start_chords=2,
            max_chords=4,
            progression=simulate.accuracy_criterion(1.0, 3),
        ),
        np.random.default_rng(0),
    )
    assert not run.finished
    assert metrics.sessions_to_finish(run) is None
    assert metrics.sessions_to_reach(run, 4) is None
