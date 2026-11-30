# Weighting simulations

Tools for comparing algorithms that choose which chord the trainer plays
next (see [issue #35](https://github.com/pganssle/cim/issues/35)). This is
analysis code; nothing here is part of the site or the Android app, and the
directory is excluded from the Jekyll build.

## Running

Requires [uv](https://docs.astral.sh/uv/) and, for the tests, Node (the
version in `.nvmrc` is fine). From this directory:

```sh
# Execute the notebook from top to bottom into a (git-ignored) .ipynb
uv run jupytext --to ipynb --execute notebooks/weighting.py -o build/weighting.ipynb

# Or work on it interactively: in JupyterLab, right-click
# notebooks/weighting.py and choose Open With > Notebook
uv run jupyter lab

# Tests
uv run pytest
uv run pytest --cov=cim_weighting --cov-report=term-missing
```

The first `uv run` creates `.venv/` from `pyproject.toml` and `uv.lock`.

The notebook takes a minute or two with the default 12 replicate runs per
configuration. Set `CIM_REPLICATES` for more. Setting `CIM_STATE_FILE` to a
state file exported from the app enables the last section, which tabulates
that history; the file is only read.

The notebook is stored as a
[jupytext](https://jupytext.readthedocs.io/) `py:percent` script rather
than an `.ipynb`. That keeps outputs and figures out of the repository by
construction instead of relying on a stripping step, and it diffs as
ordinary Python. `*.ipynb` and `build/` are git-ignored here.

## Layout

```
pyproject.toml, uv.lock     dependencies (input spec + lockfile)
notebooks/weighting.py      the experiments
src/cim_weighting/
    chords.py               chord list from _data/chords.yml; a pitch-based similarity guess
    history.py              Trial, Session, and a reader for exported state files
    production.py           port of the weighting code in js/cim.js
    schedulers.py           weighting algorithms
    learners.py             simulated learners
    simulate.py             the session loop, level progression, replicate runs
    metrics.py              summaries of runs
tests/
    run_cim.mjs             evaluates the real js/cim.js under Node
    test_js_crosscheck.py   compares production.py against it
    ...
```

## The pieces

**Schedulers** (`schedulers.py`). A `Scheduler` is a name plus two
functions. `session_weights(context)` returns a probability per chord at the
start of a session, given all completed sessions; `trial_adjustment(weights,
trials_so_far, target_number)` may modify them before each draw (the app
does not, which is the default). To try a new algorithm, write the function
and wrap it:

```python
def my_weights(context: schedulers.Context) -> np.ndarray:
    ...

mine = schedulers.Scheduler(name="mine", session_weights=my_weights)
```

Provided: the production algorithm with adjustable constants; a version of
it computed from rates rather than counts; uniform; and within-session
adjustments (streak penalty, minimum gap, run cap, session quota) that can
be combined with `schedulers.chain`.

**Learners** (`learners.py`). A learner gives the probability of each answer
to a chord and returns its updated self after a trial. Three are provided:
`StaticLearner` (fixed confusion probabilities, no learning),
`StrengthLearner` (per-chord strength and per-pair discrimination that grow
with practice; strength decays without it) and `RepeatCueLearner` (wraps
another learner so that an immediate repeat is answered from the previous
trial's feedback and teaches little). None has been fitted to children.
Their assumptions are in the docstrings and the parameters are meant to be
varied.

**Simulation** (`simulate.py`). `simulate.run` plays sessions of
`target_number` trials, several a day, recomputing weights between sessions
as the app does, and adds a chord when a `Progression` rule says so.
`simulate.replicate` repeats that over seeds. Each session records the
trials, the weights, and the learner's accuracy without cues.

## Fidelity to the app

`production.py` mirrors `calculate_coefficients`, `merge_matrices`,
`get_current_coefficients` and `random_elem`. `tests/run_cim.mjs` loads the
unmodified `js/cim.js` into a `node:vm` context with a few browser globals
stubbed, sets the state those functions read, and returns what they
compute; `tests/test_js_crosscheck.py` compares the results with the port
on several hundred generated confusion matrices and session histories. If
the weighting code in `cim.js` changes, that test fails until the port is
updated.

The simulation assumes each session is ended with the reset button after
`target_number` identifications, which is when the app recomputes weights.
