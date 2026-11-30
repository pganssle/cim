# ---
# jupyter:
#   jupytext:
#     formats: py:percent
#     text_representation:
#       extension: .py
#       format_name: percent
#   kernelspec:
#     display_name: Python 3
#     language: python
#     name: python3
# ---

# %% [markdown]
# # Comparing chord weighting algorithms
#
# Background for [issue #35](https://github.com/pganssle/cim/issues/35). The
# app picks each chord by a weighted random draw; the weights are recomputed
# between sessions from the confusion matrices of roughly the last week at
# the current level. The questions from the issue:
#
# 1. **Feedback ("shots on goal").** Do chords that are played more get
#    weighted higher because they have had more chances to be missed, rather
#    than because they are harder?
# 2. **Runs.** A hard chord can take much of the probability, producing runs
#    of the same chord that can be answered from the previous trial. Would
#    down-weighting the chord just played help?
# 3. **The mistaken-for chord.** When A is answered as B, should B be played
#    more (`w_m = 1.5` today) or less? Could B be lost if it is played too
#    little?
#
# What the algorithm in `js/cim.js` actually does (this differs from the
# description in the issue in a few places):
#
# * The un-normalized coefficient of chord *i* is
#   `M[i,i] + 5 * (times i was played and missed) + 1.5 * (times i was wrongly chosen)`.
#   There is no multiplication by the number of times *i* was played (the
#   comment in the code and the formula in the issue both include one), but
#   every term is a count, so the coefficient still grows with exposure.
# * Sessions are not filtered by length. The latest session with at least
#   `min(target, 25)` identifications sets the end of a one-week window, and
#   every session at the current level inside the window is merged, short
#   ones included.
# * History is kept per level, so the weights start again from uniform each
#   time a chord is added.
# * Chords played fewer than 5 times in the window are fixed at `1/N`.
#
# `cim_weighting.production` is a port of that code; the test suite runs the
# real JavaScript under Node and compares the two.
#
# ## What the simulations can and cannot show
#
# The estimation questions (1 and 2) can be answered with a learner that
# does not learn, and those results depend only on arithmetic. The teaching
# questions (how fast a chord is learned, whether another is lost) depend
# on a model of the child, and no such model has been validated. The models
# here are documented in `cim_weighting.learners`; where a result depends on
# one of their assumptions, the text says which. Treat those sections as a
# way to find out *which assumptions matter*, not as predictions.
#
# ## Pointers to the literature
#
# * Sakakibara (1999, 2004, *Jpn. J. Educ. Psychol.*; 2014, *Psychology of
#   Music*) describes the method as practised: 20-30 trials per session, 4-5
#   sessions a day, chords played in random order by a parent, the correct
#   answer given and the chord replayed after an error, a chord added no
#   sooner than two weeks after the last and only when the existing chords
#   are not being confused. Confusions are often one-directional. In some
#   cases a chord causing many errors was temporarily removed.
# * Mettler & Kellman (2014, *Vision Research*) and Mettler, Massey &
#   Kellman (2016, *JEP: General*): an adaptive scheduler for category
#   learning that never lets an item return until at least one or two other
#   trials have passed, "to make sure the answer does not still reside in
#   working memory", and brings missed items back soon after that.
# * Absolute pitch tests (Deutsch et al. 2006; Miyazaki et al. 2018) keep
#   successive tones more than an octave apart so that the previous trial
#   cannot serve as a reference.
# * Secondary descriptions of Eguchi's book (parent and teacher blogs; the
#   book itself was not consulted) say not to drill two confused chords
#   against each other, since that invites comparing heights, and to rest a
#   chord that keeps being missed. That is the opposite of weighting errors
#   up. There is no controlled evidence either way.
# * Kornell & Bjork (2008), Kang & Pashler (2012), Zulkiply & Burt (2013),
#   Carvalho & Goldstone (2014): in adults learning visual categories,
#   interleaving helps most when the categories are easily confused, which
#   is attributed to contrast between successive items of different
#   categories. This points the other way from the Eguchi advice.
# * Stewart, Brown & Chater (2005, *Psych. Review*): adults identifying
#   tones lean on the previous stimulus and its feedback. Vlach, Sandhofer &
#   Kornell (2008, *Cognition*): three-year-olds learned far less from
#   back-to-back presentations than from ones 30 s apart.
# * Nie et al. (2018, AISTATS): estimates from adaptively collected data are
#   biased, because sampling depends on earlier outcomes.

# %%
import datetime
import os
import pathlib
import time
from collections.abc import Callable, Mapping, Sequence

import matplotlib.pyplot as plt
import numpy as np

from cim_weighting import (
    chords,
    history,
    learners,
    metrics,
    production,
    schedulers,
    simulate,
)

# %% [markdown]
# `REPLICATES` scales every experiment. The default keeps the whole notebook
# to a few minutes; raise it (or set `CIM_REPLICATES`) for tighter intervals.

# %%
REPLICATES = int(os.environ.get("CIM_REPLICATES", "12"))
SEEDS = tuple(range(REPLICATES))
STARTED = time.monotonic()

CHORDS = chords.load_chords()
SIMILARITY = chords.pitch_similarity(CHORDS)

# One colour per algorithm, the same in every figure.
PALETTE = {
    "production": "#2a78d6",
    "rate": "#eb6834",
    "sharp rate": "#1baf7a",
    "uniform": "#8a8a85",
    "production + streak": "#e87ba4",
    "sharp rate + gap": "#6250d6",
    "sharp rate + gap + quota": "#008300",
}
CHORD_PALETTE = ("#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300")

plt.rcParams.update(
    {
        "figure.dpi": 110,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": True,
        "grid.color": "#e1e0d9",
        "grid.linewidth": 0.6,
        "lines.linewidth": 1.8,
        "legend.frameon": False,
        "font.size": 9,
    }
)


def interval_bars(
    ax: plt.Axes,
    values: Mapping[str, Sequence[float]],
    xlabel: str,
    colors: Mapping[str, str] | None = None,
) -> None:
    """Horizontal bars of the mean of each entry with a 95% interval."""
    labels = list(values)
    intervals = [metrics.mean_interval(values[label]) for label in labels]
    positions = np.arange(len(labels))[::-1]
    means = np.array([i.mean for i in intervals])
    errors = np.array([[i.mean - i.low, i.high - i.mean] for i in intervals]).T
    bar_colors = [(colors or PALETTE).get(label, "#8a8a85") for label in labels]
    ax.barh(positions, means, xerr=errors, color=bar_colors, height=0.6,
            error_kw={"ecolor": "#0b0b0b", "elinewidth": 1, "capsize": 2})
    for position, interval in zip(positions, intervals, strict=True):
        ax.text(interval.high, position, f"  {interval.mean:.3g}", va="center")
    ax.set_yticks(positions, labels)
    ax.set_xlabel(xlabel)
    ax.grid(axis="y", visible=False)
    ax.margins(x=0.15)


# %% [markdown]
# ## The candidate algorithms
#
# * **production**: the current algorithm.
# * **rate**: the same formula with rates in place of counts:
#   `1 + 4 * (error rate of i) + 1.5 * (rate at which i is wrongly chosen)`,
#   with each chord's rates shrunk towards the pooled rate (10 pseudo-trials)
#   and the same floors. With equal exposure this is identical to
#   production.
# * **sharp rate**: as *rate* but with `w_w = 30`. The rate formula is far
#   less aggressive than production turns out to be (see below), so this
#   variant is there to separate "uses rates" from "focuses less".
# * **streak penalty**: after a run of *r* presentations of a chord,
#   multiply its weight by `factor ** r` for the next draw (the idea in the
#   issue).
# * **gap**: a chord cannot return until `delay` other trials have passed
#   (Kellman's enforced delay); at least two chords always stay eligible.
# * **quota**: draw without replacement from a session's worth of
#   presentations, so each session's composition is close to the weights.
# * **uniform**: every chord equally likely, as a reference.
#
# Variants with a different `w_m` appear in the section on the mistaken-for
# chord. A new algorithm is a function from a `schedulers.Context` to an
# array of weights, wrapped in `schedulers.Scheduler`.

# %%
PRODUCTION = schedulers.production_scheduler("production")
RATE = schedulers.rate_scheduler("rate")
SHARP_RATE = schedulers.rate_scheduler("sharp rate", wrong_weight=30.0)
UNIFORM = schedulers.uniform("uniform")
PRODUCTION_STREAK = schedulers.production_scheduler(
    "production + streak", trial_adjustment=schedulers.streak_penalty(0.3)
)
SHARP_RATE_GAP = schedulers.rate_scheduler(
    "sharp rate + gap", wrong_weight=30.0, trial_adjustment=schedulers.minimum_gap(1)
)
SHARP_RATE_GAP_QUOTA = schedulers.rate_scheduler(
    "sharp rate + gap + quota",
    wrong_weight=30.0,
    trial_adjustment=schedulers.chain(schedulers.session_quota, schedulers.minimum_gap(1)),
)

# %% [markdown]
# ## 1. Feedback from exposure
#
# ### Where the weights settle
#
# Take a learner whose error rates never change. If chords are played with
# probabilities *p*, the expected confusion matrix is `p[i] * P[i, j]`, and
# the algorithm maps it to new probabilities. Repeating that map shows where
# the weights settle with unlimited data, with no randomness involved.
#
# Six chords, five of them answered wrongly 5% of the time, and one (not the
# newest) with the error rate on the x axis.

# %%
N_STATIC = 6
HARD = 2


def matrix_context(matrix: history.FloatArray) -> schedulers.Context:
    start = datetime.datetime(2024, 1, 1, tzinfo=datetime.UTC)
    session = history.Session(start_time=start, confusion=np.round(matrix))
    return schedulers.Context(
        history=(session,),
        n_chords=len(matrix),
        target_number=25,
        now=start + datetime.timedelta(hours=1),
    )


def settled_weights(
    confusion: history.FloatArray,
    weights_from_matrix: Callable[[history.FloatArray], history.FloatArray],
    iterations: int = 300,
) -> history.FloatArray:
    """Iterate weights -> expected counts -> weights from a uniform start."""
    weights = np.full(len(confusion), 1.0 / len(confusion))
    for _ in range(iterations):
        weights = weights_from_matrix(weights[:, None] * confusion * 1e6)
    return weights


def static_learner(hard_error: float, base_error: float = 0.05) -> learners.StaticLearner:
    rates = np.full(N_STATIC, base_error)
    rates[HARD] = hard_error
    return learners.StaticLearner.from_error_rates(rates)


hard_errors = np.linspace(0.05, 0.4, 36)
settled = {
    "production": [
        settled_weights(static_learner(e).confusion, production.calculate_coefficients)[HARD]
        for e in hard_errors
    ],
    "rate": [
        settled_weights(
            static_learner(e).confusion,
            lambda m: schedulers.rate_weights(matrix_context(m), prior_strength=0.0),
            iterations=3,
        )[HARD]
        for e in hard_errors
    ],
    "sharp rate": [
        settled_weights(
            static_learner(e).confusion,
            lambda m: schedulers.rate_weights(
                matrix_context(m), prior_strength=0.0, wrong_weight=30.0
            ),
            iterations=3,
        )[HARD]
        for e in hard_errors
    ],
}

fig, ax = plt.subplots(figsize=(6.4, 3.6))
for name, values in settled.items():
    ax.plot(hard_errors, values, color=PALETTE[name], label=name)
ax.axhline(1 / N_STATIC, color="#8a8a85", linewidth=0.8, linestyle=":")
ax.text(0.4, 1 / N_STATIC + 0.01, "uniform", ha="right", color="#52514e")
ax.set_xlabel("error rate of the hard chord (the others: 0.05)")
ax.set_ylabel("settled probability of the hard chord")
ax.set_title("Where the weights settle, six chords, unlimited data")
ax.set_ylim(0, 0.7)
ax.legend(loc="lower right")
plt.show()

print("production, hard chord at 0.075 vs 0.05:",
      np.round(settled_weights(static_learner(0.075).confusion,
                               production.calculate_coefficients), 3))

# %% [markdown]
# With counts, playing a chord more makes its coefficient larger, which
# makes it played more. The settled state is not proportional to anything:
# a chord that is slightly harder than the rest ends up with most of the
# probability that the floors leave free (the other old chords sit near
# `1/(10+N)` and the newest at `1/N`). The curve for production jumps as
# soon as the error rates differ. With rates, the weight follows the error
# rate and there is nothing to iterate.
#
# So the suspicion in the issue is right in one sense: exposure feeds back
# into the weight. When all chords are equally hard the uniform state is
# still where the weights settle, but small real differences are amplified
# to the limits set by the floors.
#
# ### With sampling noise
#
# The same thing with finite sessions (25 trials, 4 a day, the one-week
# window). First all six chords at a 15% error rate, then one chord at 15%
# and the rest at 5%.

# %%
STATIC_SESSIONS = 160
static_settings = simulate.Settings(
    n_sessions=STATIC_SESSIONS, start_chords=N_STATIC, max_chords=N_STATIC
)

equal_runs = {
    s.name: simulate.replicate(s, static_learner(0.15, 0.15), static_settings, SEEDS)
    for s in (PRODUCTION, RATE)
}
unequal_runs = {
    s.name: simulate.replicate(s, static_learner(0.15), static_settings, SEEDS)
    for s in (PRODUCTION, RATE, SHARP_RATE)
}

fig, axes = plt.subplots(2, 2, figsize=(9, 5.6), sharex=True, sharey=True)
for column, name in enumerate(("production", "rate")):
    for row, runs in enumerate((equal_runs, unequal_runs)):
        ax = axes[row, column]
        weights = metrics.weights_by_session(runs[name][0], N_STATIC)
        for chord in range(N_STATIC):
            ax.plot(weights[:, chord], color=CHORD_PALETTE[chord], linewidth=1.2,
                    label=CHORDS[chord].display + (" (hard)" if row and chord == HARD else ""))
        ax.set_title(f"{name}: " + ("all chords 15% errors" if row == 0
                                    else "one chord 15%, others 5%"))
        if row == 1:
            ax.set_xlabel("session")
        if column == 0:
            ax.set_ylabel("weight")
axes[1, 1].legend(ncols=2, loc="upper right")
fig.suptitle("Weights over time for one simulated history (seed 0)")
fig.tight_layout()
plt.show()

# %%
LATE = slice(STATIC_SESSIONS // 2, None)


def late_weights(runs: Sequence[simulate.Run]) -> history.FloatArray:
    """Mean weight per chord over the second half of each run."""
    return np.array(
        [metrics.weights_by_session(run, N_STATIC)[LATE].mean(axis=0) for run in runs]
    )


fig, axes = plt.subplots(1, 2, figsize=(9, 2.8))
interval_bars(
    axes[0],
    {name: [float(np.abs(metrics.weights_by_session(run, N_STATIC)[LATE][:, :-1]
                         - 1 / N_STATIC).mean()) for run in runs]
     for name, runs in equal_runs.items()},
    "mean |weight - 1/6| (equal chords)",
)
interval_bars(
    axes[1],
    {name: late_weights(runs)[:, HARD] for name, runs in unequal_runs.items()},
    "weight of the 15% chord (others 5%)",
)
fig.suptitle(f"Second half of each run, {REPLICATES} runs, 95% intervals")
fig.tight_layout()
plt.show()

# %% [markdown]
# With equal chords, production's weights wander further from uniform than
# the rate version's, but they do not run away: nothing favours one chord
# over another for long. With one chord three times as error-prone, the
# simulation matches the settled state above: production gives it around
# half of all trials, the rate version a little more than its even share,
# and the sharp rate version something in between that tracks the size of
# the difference.
#
# Whether focusing that hard is *bad* is a separate question, taken up in
# section 4. The point here is that it is not a chosen property: the
# constants `w_w = 5`, `w_m = 1.5` describe a much milder preference than
# the one the feedback produces.

# %% [markdown]
# ## 2. Runs of the same chord
#
# If a chord is drawn independently with probability *p* on every trial, a
# fraction *p* of its presentations follow another presentation of the same
# chord. With production giving a hard chord half the trials, half of what
# the child hears of that chord is a repeat.
#
# Same static learner as above (one chord at 15% errors), second half of
# each run.

# %%
run_schedulers = (
    PRODUCTION,
    PRODUCTION_STREAK,
    schedulers.production_scheduler(
        "production + gap", trial_adjustment=schedulers.minimum_gap(1)
    ),
    schedulers.production_scheduler(
        "production + cap 2", trial_adjustment=schedulers.run_cap(2)
    ),
    RATE,
    SHARP_RATE,
    SHARP_RATE_GAP,
)
RUN_COLORS = {**PALETTE, "production + gap": "#eda100", "production + cap 2": "#e34948"}


def second_half(run: simulate.Run) -> simulate.Run:
    return simulate.Run(
        scheduler=run.scheduler,
        records=run.records[len(run.records) // 2:],
        finished=run.finished,
        learner=run.learner,
    )


run_runs = {
    s.name: [second_half(r) for r in
             simulate.replicate(s, static_learner(0.15), static_settings, SEEDS)]
    for s in run_schedulers
}

fig, axes = plt.subplots(1, 2, figsize=(10, 3.4))
interval_bars(
    axes[0],
    {name: [metrics.repeat_fraction(r) for r in runs] for name, runs in run_runs.items()},
    "fraction of trials repeating the previous chord",
    RUN_COLORS,
)
MAX_RUN = 7
width = 0.8 / 4
for offset, name in enumerate(("production", "production + streak", "production + cap 2", "rate")):
    distribution = metrics.run_length_distribution(run_runs[name], MAX_RUN)
    axes[1].bar(np.arange(1, MAX_RUN + 1) + (offset - 1.5) * width, distribution,
                width=width * 0.9, color=RUN_COLORS[name], label=name)
axes[1].set_xticks(range(1, MAX_RUN + 1), [*map(str, range(1, MAX_RUN)), f"{MAX_RUN}+"])
axes[1].set_xlabel("length of the run a trial belongs to")
axes[1].set_ylabel("fraction of trials")
axes[1].legend()
fig.tight_layout()
plt.show()

print("share of the hard chord:",
      {name: round(float(np.mean([metrics.presentation_share(r, N_STATIC)[HARD]
                                  for r in runs])), 2)
       for name, runs in run_runs.items()})

# %% [markdown]
# Under production about a quarter of all trials repeat the previous chord,
# and roughly one trial in ten sits in a run of four or more. A streak
# penalty of 0.3 removes most repeats; a gap of one removes all of them. A
# cap on run length alone leaves the repeat rate where the rate version has
# it. Note the side effect printed above: any rule against repeats also
# limits how much of a session one chord can take (to one half, for a gap
# of one), so it counteracts the concentration from section 1 as well.
#
# With only two chords a ban on repeats would make the order strictly
# alternate, which is predictable; `minimum_gap` therefore leaves two-chord
# levels alone and `run_cap` is the alternative there.
#
# ### What repeats do to the score
#
# Now let an immediate repeat be answered correctly 95% of the time
# whatever the learner knows (`RepeatCueLearner`; the 95% is an assumption).
# The learner's knowledge is unchanged, so the true accuracy on the hard
# chord is still 85%.

# %%
cue_learner = learners.RepeatCueLearner(static_learner(0.15))
cue_runs = {
    s.name: [second_half(r) for r in
             simulate.replicate(s, cue_learner, static_settings, SEEDS)]
    for s in (PRODUCTION, PRODUCTION_STREAK, RATE, SHARP_RATE_GAP)
}


def observed_chord_accuracy(run: simulate.Run, chord: int) -> float:
    matrix = sum(s.confusion for s in run.sessions)
    return float(matrix[chord, chord] / matrix[chord].sum())


fig, ax = plt.subplots(figsize=(6.4, 2.6))
interval_bars(
    ax,
    {name: [observed_chord_accuracy(r, HARD) for r in runs]
     for name, runs in cue_runs.items()},
    "recorded accuracy on the hard chord",
)
ax.axvline(0.85, color="#0b0b0b", linewidth=0.8, linestyle="--")
ax.text(0.85, len(cue_runs) - 0.45, " true accuracy without a cue", va="bottom", ha="left")
ax.set_xlim(0.7, 1.0)
plt.show()

# %% [markdown]
# If repeats are easy, the recorded accuracy of the chord that is played
# most is inflated the most: about five points here under production, two
# under the rate version (which still repeats at the chance rate), and none
# with a gap. That matters twice. The parent sees a better score than the
# child's knowledge warrants when deciding whether to add a chord, and the
# weights are computed from errors that the runs themselves suppress.
# Whether repeats really are that easy for a small child is the assumption.
# The working memory argument in the perceptual learning literature, the
# design of absolute pitch tests and the spacing result in three-year-olds
# all point that way, but none of them measured it on this task.

# %% [markdown]
# ## 3. The mistaken-for chord
#
# This needs a learner that learns. `StrengthLearner` (see its docstring)
# has a per-chord strength that grows with practice and decays without it,
# and a per-pair discrimination that grows when the pair is confused. Its
# relevant assumptions:
#
# * A new chord is mostly answered as an established similar chord, not the
#   other way round (this matches the one-directional errors Sakakibara
#   reports).
# * `capture`: a stronger chord attracts more wrong answers. With this on,
#   playing B more makes "A answered as B" more likely.
# * `contrast_rate`: extra learning about a pair when its two chords are
#   heard back to back. This is the mechanism by which playing B more could
#   *help*; it is off by default.
#
# Scenario: five chords are well established and Orange (C/E) is added. Its
# closest neighbour is Green (G/D). The schedulers differ only in `w_m`.

# %%
N_PAIR = 6
PAIR_SESSIONS = 80
pair_settings = simulate.Settings(n_sessions=PAIR_SESSIONS, start_chords=N_PAIR, max_chords=N_PAIR)

wm_schedulers = tuple(
    schedulers.production_scheduler(f"production, w_m={w:g}", mistaken_for_weight=w)
    for w in (0.0, 0.5, 1.5, 4.0)
) + tuple(
    schedulers.rate_scheduler(f"sharp rate, w_m={w:g}", wrong_weight=30.0, mistaken_for_weight=w)
    for w in (0.0, 1.5, 10.0)
)
WM_COLORS = {s.name: PALETTE["production" if s.name.startswith("production") else "sharp rate"]
             for s in wm_schedulers}

pair_learners = {
    "default": learners.StrengthParameters(),
    "contrast_rate=0.3": learners.StrengthParameters(contrast_rate=0.3),
    "capture=0": learners.StrengthParameters(capture=0.0),
}
MASTERY = 0.9


def sessions_to_mastery(run: simulate.Run, n_chords: int, threshold: float = MASTERY) -> float:
    """First session after which every chord's true accuracy is at least the
    threshold (the run length if that never happens)."""
    accuracy = metrics.accuracy_by_session(run, n_chords)
    reached = np.flatnonzero(accuracy.min(axis=1) >= threshold)
    return float(reached[0] + 1) if len(reached) else float(len(run.records))


pair_runs = {
    label: {
        s.name: simulate.replicate(
            s,
            learners.StrengthLearner.create(
                SIMILARITY[:N_PAIR, :N_PAIR], parameters, known_chords=N_PAIR - 1
            ),
            pair_settings,
            SEEDS,
        )
        for s in wm_schedulers
    }
    for label, parameters in pair_learners.items()
}

fig, axes = plt.subplots(1, 3, figsize=(12, 3.4), sharex=True)
for ax, (label, by_scheduler) in zip(axes, pair_runs.items(), strict=True):
    interval_bars(
        ax,
        {name: [sessions_to_mastery(r, N_PAIR) for r in runs]
         for name, runs in by_scheduler.items()},
        f"sessions until every chord is at {MASTERY:.0%}",
        WM_COLORS,
    )
    ax.set_title(f"learner: {label}")
    if ax is not axes[0]:
        ax.set_yticklabels([])
fig.tight_layout()
plt.show()

green = N_PAIR - 2
print("share of trials in the first 20 sessions: Green (mistaken-for) / Orange (new), default learner")
for name, runs in pair_runs["default"].items():
    counts = np.sum([metrics.presentation_counts(r, N_PAIR)[:20].sum(axis=0) for r in runs], axis=0)
    share = counts / counts.sum()
    print(f"  {name:28s} {share[green]:.2f} / {share[-1]:.2f}")

# %% [markdown]
# In these learners `w_m` moves the result very little. Within the
# production algorithm, going from 0 to 4 shifts some trials from the new
# chord to the mistaken-for chord and costs a few sessions in the default
# learner; lower `w_m` is slightly ahead because the trials go to the new
# chord instead. With the contrast mechanism switched on everything is
# faster and the differences between values of `w_m` disappear into the
# intervals, but the order does not reverse: the new chord's trials already
# alternate with other chords most of the time. In the rate version `w_m`
# has no visible effect. The larger difference in the figure is between the
# two families, which is the concentration effect from section 1.
#
# What this does and does not show: under a model where the new chord needs
# practice and the established chord does not, moving trials from A to B
# cannot help much, and nothing here supports `w_m > 1`. Nor does it give a
# reason to expect much from lowering it. It does not address a B that is
# itself recently learned; that is the next section. And if confusions in
# real children are driven by something this model lacks (the confusions
# between inversions of a triad that Sakakibara describes as a stage, for
# instance, or a contrast benefit that needs the two chords to be strictly
# adjacent), the answer could differ.

# %% [markdown]
# ## 4. A sequence of levels: speed, forgetting and premature advancement
#
# Start with two chords and add one whenever each of the last eight sessions
# at the level (two days) scored at least 92%, up to six chords. (The Eguchi
# criterion is two weeks without confusions; the shorter criterion keeps the
# simulation small and is applied to every algorithm alike.) The learner is
# the strength learner with the repeat cue, so recorded scores can overstate
# knowledge, and chords learned at earlier levels can decay if they are
# rarely played.

# %%
N_COURSE = 6
course_settings = simulate.Settings(
    n_sessions=500,
    start_chords=2,
    max_chords=N_COURSE,
    progression=simulate.accuracy_criterion(threshold=0.92, sessions=8),
)
course_learner = learners.RepeatCueLearner(
    learners.StrengthLearner.create(SIMILARITY[:N_COURSE, :N_COURSE])
)
course_schedulers = (
    PRODUCTION,
    PRODUCTION_STREAK,
    RATE,
    SHARP_RATE,
    SHARP_RATE_GAP,
    SHARP_RATE_GAP_QUOTA,
    UNIFORM,
)
course_runs = {
    s.name: simulate.replicate(s, course_learner, course_settings, SEEDS)
    for s in course_schedulers
}


def accuracy_at_advancement(run: simulate.Run) -> float:
    """Mean over level changes of the lowest true accuracy of any chord at
    the moment the criterion was met."""
    levels = metrics.chords_by_session(run)
    last_of_level = np.flatnonzero(np.diff(levels) > 0)
    if run.finished:
        last_of_level = np.append(last_of_level, len(levels) - 1)
    return float(np.mean([run.records[i].accuracy.min() for i in last_of_level]))


def lowest_old_chord_accuracy(run: simulate.Run) -> float:
    """Lowest true accuracy reached by any chord from an earlier level,
    ignoring the first sessions of each level (where the arrival of the new
    chord, not neglect, lowers accuracy)."""
    lowest = 1.0
    levels = metrics.chords_by_session(run)
    for n_chords in range(3, N_COURSE + 1):
        sessions = np.flatnonzero(levels == n_chords)[10:]
        for index in sessions:
            lowest = min(lowest, float(run.records[index].accuracy[: n_chords - 1].min()))
    return lowest


fig, axes = plt.subplots(2, 2, figsize=(11, 6.4))
panels = (
    (lambda r: float(len(r.records)), "sessions until the six-chord criterion is met"),
    (accuracy_at_advancement, "lowest true accuracy when a level's criterion is met"),
    (lowest_old_chord_accuracy, "lowest true accuracy of an earlier chord, later in a level"),
    (metrics.repeat_fraction, "fraction of trials repeating the previous chord"),
)
for ax, (metric, label) in zip(axes.flat, panels, strict=True):
    interval_bars(
        ax, {name: [metric(r) for r in runs] for name, runs in course_runs.items()}, label
    )
fig.suptitle(f"Two to six chords, {REPLICATES} runs per algorithm, 95% intervals")
fig.tight_layout()
plt.show()

print("runs that did not finish in", course_settings.n_sessions, "sessions:",
      {name: sum(not r.finished for r in runs) for name, runs in course_runs.items()})

# %%
fig, axes = plt.subplots(1, 3, figsize=(12, 3.2), sharey=True)
for ax, name in zip(axes, ("production", "sharp rate + gap", "uniform"), strict=True):
    run = course_runs[name][0]
    accuracy = metrics.accuracy_by_session(run, N_COURSE)
    for chord in range(N_COURSE):
        ax.plot(accuracy[:, chord], color=CHORD_PALETTE[chord], linewidth=1.2,
                label=CHORDS[chord].display)
    ax.set_title(name)
    ax.set_xlabel("session")
axes[0].set_ylabel("true accuracy (no cue)")
axes[-1].legend(ncols=2, loc="lower right")
fig.suptitle("True accuracy per chord in one simulated history (seed 0)")
fig.tight_layout()
plt.show()

# %% [markdown]
# Read the four panels together; a short time to criterion is only good if
# the criterion was met honestly and earlier chords survived.
#
# * **Speed.** The algorithms differ by roughly 15% from fastest to slowest
#   and most of the intervals overlap. Those that put more trials on the new
#   chord (production, sharp rate) tend to finish sooner than the mild rate
#   version or uniform. In this learner, practice on a chord has
#   diminishing returns and established chords are retained at the floor
#   rate, so concentration pays; the feedback in production is in effect
#   doing the job of a large `w_w`.
# * **Repeat rules** make the course somewhat *longer*, not shorter. Two
#   things contribute: the recorded score is no longer inflated, so the same
#   criterion takes more knowledge to pass (second panel: levels are passed
#   at a true accuracy one to two points higher), and one chord can take at
#   most half the trials.
# * **Earlier chords** dip lowest under uniform and the unconstrained
#   algorithms and least under the ones with repeat rules, but the
#   differences are a few points.
#
# The assumptions carrying this:
#
# * **Diminishing returns** (learning in proportion to current confusion).
#   If a child instead needs a minimum amount of exposure spread over days
#   regardless of trial count, concentrating trials buys less than shown.
# * **Old chords are cheap to keep** (`forgetting_rate`,
#   `consolidation_trials`). The third panel is where "losing B" would
#   appear. The cell below raises the forgetting rate.
# * **Repeats teach little and are easy** (`learning_fraction`,
#   `cue_accuracy`). With `learning_fraction=1` and `cue_accuracy=0` the
#   repeat rules have no benefit left and only cap how concentrated the
#   schedule can be.
# * **The criterion.** A parent applying a stricter rule (the method's two
#   weeks without confusions) would be less exposed to inflated scores.

# %%
fragile = learners.RepeatCueLearner(
    learners.StrengthLearner.create(
        SIMILARITY[:N_COURSE, :N_COURSE],
        learners.StrengthParameters(forgetting_rate=0.03, consolidation_trials=40.0),
    )
)
fragile_runs = {
    s.name: simulate.replicate(s, fragile, course_settings, SEEDS)
    for s in (PRODUCTION, SHARP_RATE_GAP, SHARP_RATE_GAP_QUOTA, UNIFORM)
}

fig, axes = plt.subplots(1, 2, figsize=(11, 2.8))
interval_bars(
    axes[0],
    {name: [float(len(r.records)) for r in runs] for name, runs in fragile_runs.items()},
    "sessions until the six-chord criterion is met (500 = not met)",
)
interval_bars(
    axes[1],
    {name: [lowest_old_chord_accuracy(r) for r in runs] for name, runs in fragile_runs.items()},
    "lowest true accuracy of an earlier chord, later in a level",
)
fig.suptitle("The same course with a learner that forgets six times faster")
fig.tight_layout()
plt.show()

# %% [markdown]
# With faster forgetting, production still meets the criterion soonest, but
# it does so with earlier chords at a lower true accuracy than the variants
# with a gap, which in turn take longer. The algorithm that looks best
# depends on which of the two panels is given more weight, and on a
# forgetting rate that is not known. The exported histories can speak to
# that: if chords held at the floor for weeks stay near their earlier
# accuracy, the default learner is the closer one.
#
# ## Summary
#
# Firm, because they depend only on the algorithm:
#
# * The production coefficients are counts, and that creates feedback. A
#   chord that is somewhat harder than the others ends up with most of the
#   probability the floors leave free, and the remaining old chords sit near
#   `1/(10+N)`. The constants 5 and 1.5 do not describe the resulting
#   preference.
# * With equal chords the weights do not run away, but they wander more than
#   a rate-based version's.
# * Independent draws from concentrated weights produce repeats at a rate
#   equal to the weight. A streak penalty or a one-trial gap removes them
#   and, as a side effect, limits concentration.
#
# Conditional on the learner model:
#
# * Concentrating on the weakest chord speeds things up when learning has
#   diminishing returns and old chords are retained cheaply; it costs
#   retention of older chords when forgetting is fast.
# * If immediate repeats are easy, scores are inflated most where the
#   weights are most concentrated, and levels are passed with less
#   knowledge.
# * `w_m` matters much less than the other choices, in either direction.

# %% [markdown]
# ## 5. Optional: a real exported state
#
# Set `CIM_STATE_FILE` to the path of a state file downloaded from the app
# to see, for each level of each profile, how often each chord was played
# compared to the floor, the weights production would compute at the end of
# the level's history, and the rate version's weights from the same data.
# Nothing is read unless the variable is set, and nothing is written.

# %%
state_path = os.environ.get("CIM_STATE_FILE")
if state_path is None:
    print("CIM_STATE_FILE is not set; skipping.")
else:
    names = [chord.name for chord in CHORDS]
    state = history.load_state(pathlib.Path(state_path).expanduser(), names)
    for profile, levels in state.items():
        for n_chords, sessions in sorted(levels.items()):
            total = production.merge_matrices(sessions, n_chords)
            played = total.sum(axis=1)
            if played.sum() < 500 or n_chords < 3:
                continue
            context = schedulers.Context(
                history=sessions,
                n_chords=n_chords,
                target_number=25,
                now=sessions[-1].start_time + datetime.timedelta(minutes=30),
            )
            with np.errstate(invalid="ignore"):
                accuracy = np.diag(total) / played
            print(f"\n{profile}: level {names[n_chords - 1]}, {len(sessions)} sessions, "
                  f"{played.sum()} trials, floor {1 / (10 + n_chords):.3f}")
            print(f"  {'chord':12s} {'share':>6s} {'accuracy':>8s} {'production':>10s} {'rate':>6s}")
            rows = zip(
                names,
                played / played.sum(),
                accuracy,
                schedulers.production_weights(context),
                schedulers.rate_weights(context),
                strict=False,
            )
            for name, share, acc, prod, rate in rows:
                print(f"  {name:12s} {share:6.3f} {acc:8.2f} {prod:10.3f} {rate:6.3f}")

# %%
print(f"Notebook ran in {time.monotonic() - STARTED:.0f} s with {REPLICATES} replicates.")
