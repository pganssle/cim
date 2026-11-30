let TONE_SAMPLERS = {};

// In the Capacitor app all assets are bundled in the APK and served locally,
// so there is nothing for a service worker to cache; a cache-first worker
// would only risk serving stale content across app updates.
if ("serviceWorker" in navigator && !window.Capacitor) {
    navigator.serviceWorker.register("../sw.js").then(
        (registration) => {
            console.log("Service worker successfully registered.");
        },
        (error) => {
            console.error(`Service worker registration failed: ${error}`);
        }
    );

}

function start_tone() {
    if (!_TONE_STARTED) {
        Tone.start();
        Tone.loaded().then(() => _TONE_STARTED = true);
    }
}

function get_sampler(instrument) {
    if (TONE_SAMPLERS[instrument] === undefined) {
        const instrument_info = INSTRUMENT_INFO[instrument];
        if (instrument_info.legacy) {
            TONE_SAMPLERS[instrument] = get_sampler(instrument_info.fallback);
        } else {
            const sampler = new Tone.Sampler({
                urls: instrument_info.sample_files,
                release: 1,
                baseUrl: instrument_info.base_url,
            }).toDestination();
            TONE_SAMPLERS[instrument] = sampler;
            Tone.loaded().then(() => sampler.volume.value = 0);
        }
    }

    start_tone();
    return TONE_SAMPLERS[instrument];
}

function get_current_sampler() {
    return get_sampler(STATE.current_instrument);
}

function get_current_timestamp() {
    return Date.now() / 1000;
}

function get_current_date() {
    return new Date(get_current_timestamp() * 1000);
}

function _pad_number(value, padding) {
    return String(value).padStart(padding, '0');
}

function format_date(d) {
    return d.getFullYear() + "-" +
        _pad_number(d.getMonth() + 1, 2) + "-" +
        _pad_number(d.getDate(), 2);
}

function format_datetime(dt, offset = false) {
    let out = format_date(dt) + " " + _pad_number(dt.getHours(), 2) + ":" +
        _pad_number(dt.getMinutes(), 2);
    if (offset) {
        let tz_offset = dt.getTimezoneOffset(); // In minutes
        let sign = (tz_offset < 0) ? "-" : "+";
        tz_offset = Math.abs(tz_offset);
        let tz_hours = _pad_number(Math.floor(tz_offset / 60), 2);
        let tz_minutes = _pad_number(tz_offset % 60, 2);

        out += sign + tz_hours + ":" + tz_minutes;
    }

    return out;
}

function is_recent(timestamp) {
    return (get_current_timestamp() - timestamp) <= SESSION_TIMEOUT_TIME_SECONDS;
}

function new_tally() {
    return {
        correct: 0,
        identifications: 0,
        confusion_matrix: {},
    }
}

function new_stats() {
    return {
        current_chord: STATE !== null ? STATE.current_chord : _DEFAULT_CHORD,
        start_time: get_current_timestamp(),
        updated_time: get_current_timestamp(),
        correct: 0,
        identifications: 0,
        confusion_matrix: {},
        notes: new_tally(),
        done: false,
    }
}

let _COLORS = null;
let _CHORDS_ON = false;
let _CORRECT_COLOR = null;
let _CORRECT_NOTE = null;
let _CURRENT_COEFFICIENTS = null;
let _SELECTED_ELEM = null;
let _CORRECT_ELEM = null;
let _CORRECT_NOTE_ELEM = null;
let _SELECTED_NOTE_ELEM = null;
let _CURRENT_AUDIO = null;
let _CURRENT_NOTE_AUDIO = null;
let _CURRENT_INFOBOX = null;
let _PROFILE_CONTAINER = null;
let _INFOBOX_TRIGGERS = [];
let _AUDIO_PLAYED = false;
let _NOTE_AUDIO_PLAYED = false;
let _EMOJI_LOCK = false;
let _TRAINER_PRELOADED = false;
let _TONE_STARTED = false;
let _SESSION_HISTORY = null;
let _DOWNLOAD_ENABLED_CLICKS = 0;
let _DOWNLOAD_ENABLED_LAST_CLICK = null;
let _PENDING_IMPORT = null;
let _IMPORT_PROFILE_PLANS = [];
let _IMPORT_MERGED_STATE = null;
let _IMPORT_MERGED_HISTORY = null;
let _IMPORT_CONFLICTS = [];
let _IMPORT_CONFLICT_INDEX = 0;
let _IMPORT_CHOICE_FOR_ALL = null;
let _EASTER_EGG_CLICKS = 0;
let _EASTER_EGG_LAST_CLICK = null;
let _EASTER_EGG_ENABLED = false;
let _PERSIST_REACTION_FACE_ENABLED = false;

const _DEFAULT_CHORD = Object.keys(CHORDS_TONE)[1];
const _DEFAULT_INSTRUMENT = Object.keys(INSTRUMENT_INFO)[0];
const _DEFAULT_TARGET_NUMBER = 25;
const _DEFAULT_SHOW_CHORD_MODE = "black_only";
const _DEFAULT_REVEAL_CHORD_MODE = "always";
const _DEFAULT_CHORD_DISPLAY_MODE = "shapes_and_letters";
const _DEFAULT_SINGLE_NOTE_MODE = "white_only_on_black";
const _DEFAULT_SINGLE_NOTE_CORRECTNESS_MODE = "only_correct";
const _DEFAULT_PERSIST_REACTION_FACE = false;
const _PROFILE_SETTING_FIELDS = [
    ["name", "Profile name"],
    ["icon", "Icon"],
    ["target_number", "Target number"],
    ["show_chord_mode", "Show chord names"],
    ["reveal_chord_mode", "Reveal chord names"],
    ["chord_display_mode", "Chord name display"],
    ["single_note_mode", "Single note trainer"],
    ["single_note_correctness_mode", "Single note correctness"],
    ["persist_reaction_face", "Persist reaction face"],
];
const _GLOBAL_SETTING_FIELDS = [
    ["suppress_changelog_notifications", "Disable What's New notifications"],
];

const _INFOBOX_TRIGGER_IDS = [
    "trainer-infobox-trigger",
    "i-infobox-trigger",
    "profile-infobox-trigger",
    "profile-settings-trigger",
    "stats-history-trigger",
];

let AUDIO_FILES = null;

const STATE_KEY = "cim_state";
const SESSION_HISTORY_KEY = "cim_session_history";
const _LEGACY_USER_ID = 0;
const _GUEST_USER_ID = 100;

// After 30 minutes of inactivity call it a new session
const SESSION_TIMEOUT_TIME_SECONDS = 60 * 30;

let STATE = null;

function get_color_index(color) {
    return Object.keys(CHORDS_TONE).findIndex((x) => x === color);
}

function use_legacy(color) {
    if (INSTRUMENT_INFO[STATE.current_instrument].legacy) {
        if (color === undefined) {
            return true;
        }

        if (get_audio_files().mp3.has(color)) {
            return true;
        }
    }
    return false;
}

function get_selected_colors() {
    const chord_idx = get_color_index(STATE.current_chord);
    if (_COLORS === null) {
        _COLORS = Object.keys(CHORDS_TONE).slice(0, chord_idx + 1);
    }

    return _COLORS;
}

// TODO: Filter out non-audio files.

function get_audio_files() {
    if (AUDIO_FILES === null) {
        AUDIO_FILES = {
            "mp3": new Map(),
            "opus": new Map(),
        };

        function af_obj(filename) {
            const [base, ext] = filename.split(".");
            const [chord, color, _] = filename.split("_");

            return {
                filename: filename,
                color: color,
                chord: chord,
                ext: ext,
                elem: null,
            };
        }

        for (const file of UNSORTED_AUDIO_FILES) {
            let audio_file_obj = af_obj(file);
            let out_map = AUDIO_FILES[audio_file_obj["ext"]];
            if (!out_map.has(audio_file_obj.color)) {
                out_map.set(audio_file_obj.color, []);
            }

            out_map.get(audio_file_obj.color).push(audio_file_obj);
        }
    }

    return AUDIO_FILES;
}

function populate_flags() {
    const colors = get_selected_colors();
    const base_elem = document.getElementById("flag-holder");

    for (let wrapper_elem of base_elem.querySelectorAll(".flag-wrapper")) {
        if (colors.includes(wrapper_elem.dataset.color)) {
            wrapper_elem.classList.add("visible");
        } else {
            wrapper_elem.classList.remove("visible");
        }
    }

    if (colors.length > 9) {
        base_elem.classList.add("many");
    } else {
        base_elem.classList.remove("many");
    }

    if (colors.length < 4) {
        base_elem.classList.add("few");
    } else {
        base_elem.classList.remove("few");
    }

    if (_CHORDS_ON && get_current_profile().reveal_chord_mode === "always") {
        base_elem.classList.add("chord-notes");
    } else {
        base_elem.classList.remove("chord-notes");
    }

}

function audio_file_elem(audio_file) {
    if (audio_file.elem === null) {
        audio_file.elem = document.createElement("audio");
        audio_file.elem.classList.add("chord");
        audio_file.elem.controls = true;
        audio_file.elem.src = "static_files/chords/" + audio_file.filename;
        audio_file.elem.onended = () => {
            _AUDIO_PLAYED = true;
        };
    }

    return audio_file.elem;
}

function normal_random(mean=0, stdev=1) {
    const u = 1 - Math.random(); // Converting [0,1) to (0,1]
    const v = Math.random();
    const z = Math.sqrt( -2.0 * Math.log( u ) ) * Math.cos( 2.0 * Math.PI * v );
    // Transform to the desired mean and standard deviation:
    return z * stdev + mean;
}

function clip(n, low, high) {
    return Math.min(Math.max(n, low), high);
}


function sum(arr) {
    return arr.reduce((a, b) => a + b, 0);
}

function cumulative_sum(arr) {
    let out = new Array();
    let acc = 0;
    for (const value of arr) {
        acc += value;
        out.push(acc);
    }

    return out;
}

function random_elem(arr, weights) {
    if (weights === undefined) {
        return arr[Math.floor(Math.random() * arr.length)];
    } else {
        const cum_weights = cumulative_sum(weights);
        const number = Math.random();
        for (const [index, value] of arr.entries()) {
            if (number <= cum_weights[index]) {
                return value;
            }
        }
    }
}

function random_duration(mean=2, stdev=0.3, min=1.0, max=2.5) {
    return clip(normal_random(mean, stdev), min, max);
}


function select_new_color() {
    const weights = get_current_coefficients();
    _CORRECT_COLOR = random_elem(get_selected_colors(), weights);
    if (_SELECTED_ELEM !== null) {
        _SELECTED_ELEM.classList.remove("flag-correct");
        _SELECTED_ELEM.classList.remove("flag-incorrect");
        _SELECTED_ELEM = null;
    }

    if (_CORRECT_ELEM !== null) {
        _CORRECT_ELEM.classList.remove("flag-correct");
        _CORRECT_ELEM.classList.remove("flag-incorrect");
        _CORRECT_ELEM = null;
    }
}

function update_start_time_if_needed() {
    let stats = get_current_profile().stats;
    if (stats.identifications == 0) {
        stats.start_time = get_current_timestamp();
    }
}

function update_stats(correct_color, chosen_color) {
    const correct = correct_color === chosen_color;
    let stats = get_current_profile().stats;
    stats.identifications++;
    if (correct) {
        stats.correct++;
    }

    if (stats.confusion_matrix[correct_color] === undefined) {
        stats.confusion_matrix[correct_color] = {};
    }

    let row = stats.confusion_matrix[correct_color];
    if (row[chosen_color] === undefined) {
        row[chosen_color] = 0;
    }

    row[chosen_color] = row[chosen_color] + 1;

    stats.updated_time = get_current_timestamp();
    save_state();
}

function update_note_stats(color, correct_note, chosen_note) {
    const correct = correct_note === chosen_note;
    let stats = get_current_profile().stats;
    if (stats.notes === undefined) {
        stats.notes = new_tally();
    }

    stats.notes.identifications++;
    if (correct) {
        stats.notes.correct++;
    }

    let cm = stats.notes.confusion_matrix;
    if (cm[color] === undefined) {
        cm[color] = {};
    }

    let color_matrix = cm[color];
    if (color_matrix[correct_note] === undefined) {
        color_matrix[correct_note] = {};
    }

    let row = color_matrix[correct_note];
    if (row[chosen_note] === undefined) {
        row[chosen_note] = 0;
    }

    row[chosen_note] = row[chosen_note] + 1;

    stats.updated_time = get_current_timestamp();
    save_state();
}


function get_cat_emoji(level) {
    const emoji_levels = {
        0: '😿',
        1: '😾',
        2: '🐱',
        3: '😺',
        4: '😸',
        5: '🙀',
        6: '😻',
    };

    return emoji_levels[level];
}

function set_cat_emoji(level) {
    const emoji = get_cat_emoji(level);

    document.getElementById("reaction-emoji").innerHTML = emoji;
}


function calculate_neutral_level(percentage) {
    const level = Math.min(Math.max(0, Math.floor((percentage - 50) / 10)), 4);
    return level;
}

function calculate_percentage(correct, identifications) {
    if ((correct === undefined) != (identifications === undefined)) {
        throw "Must specify both correct and identifications or neither.";
    }
    if (correct === undefined) {
        let stats = get_current_profile().stats;

        correct = stats.correct;
        identifications = stats.identifications;
    }

    if (identifications == 0) {
        return 75;
    }

    return 100 * (correct / identifications);
}


function update_stats_display() {
    let container_elem = document.getElementById("stats-container");

    const stats = get_current_profile().stats;
    normalize_stats_object(stats);

    // Update chord stats
    const correct = stats.correct;
    const identifications = stats.identifications;
    const stats_display_elem = document.getElementById("chord-stats-display");

    update_stats_container(stats_display_elem, correct, identifications);

    if (identifications >= get_current_target_number()) {
        container_elem.classList.add("done");
    } else {
        container_elem.classList.remove("done");
    }

    if (correct == identifications) {
        container_elem.classList.add("perfect");
    } else {
        container_elem.classList.remove("perfect");
    }

    // Update single note stats
    const notes_correct = stats.notes.correct;
    const note_identifications = stats.notes.identifications;

    const note_stats_elem = document.getElementById("sn-stats-display");
    update_stats_container(note_stats_elem, notes_correct, note_identifications);
    if (note_identifications) {
        note_stats_elem.classList.add("visible");
    } else {
        note_stats_elem.classList.remove("visible");
    }

    if (!_EMOJI_LOCK) {
        reset_cat_emoji();
    }
}

function update_stats_container(container_elem, correct, identifications) {
    let correct_elem = container_elem.querySelector(".stats-correct");
    let total_elem = container_elem.querySelector(".stats-total");
    let perc_elem = container_elem.querySelector(".stats-percent");

    correct_elem.innerHTML = correct;
    total_elem.innerHTML = identifications;
    let percentage = calculate_percentage(correct, identifications);

    if (identifications > 0) {
        perc_elem.innerHTML = "(" + percentage.toFixed(1) + "%)";
    } else {
        perc_elem.innerHTML = "";
    }
}

function normalize_stats_object(stats) {
    // If we have old stats objects that don't have the `.notes` attribute, we
    // can add an empty one.
    if (stats.notes === undefined) {
        stats.notes = new_tally();
    }
}

function reset_cat_emoji() {
    set_cat_emoji(calculate_neutral_level(calculate_percentage()));
}

function select_flag(elem) {
    if (_SELECTED_ELEM !== null) {
        return;
    }
    if (_AUDIO_PLAYED === false) {
        return;
    }
    const chosen_color = elem.parentElement.dataset.color;
    const flag_holder = document.getElementById("flag-holder");

    _EMOJI_LOCK = true;
    update_start_time_if_needed();
    update_stats(_CORRECT_COLOR, chosen_color);
    update_stats_display();

    const is_correct = (chosen_color === _CORRECT_COLOR);
    if (is_correct) {
        elem.classList.add("flag-correct");
        set_cat_emoji(6);
    } else {
        elem.classList.add("flag-incorrect");
        _CORRECT_ELEM = flag_holder.querySelector("div[data-color=" + _CORRECT_COLOR + "]>div.flag");
        _CORRECT_ELEM.classList.add("flag-correct");
        set_cat_emoji(5)
    }
    _SELECTED_ELEM = elem;

    if (get_current_profile().persist_reaction_face &&
        get_current_profile().stats.identifications < get_current_target_number()) {
        _PERSIST_REACTION_FACE_ENABLED = true;
    } else {
        setTimeout(function() {
            _EMOJI_LOCK = false;
            reset_cat_emoji();
        }, 1500);
    }

    if (_CHORDS_ON && get_current_profile().reveal_chord_mode === "after_guess") {
        document.getElementById("flag-holder").classList.add("chord-notes");
    }

    if (should_load_single_note_trainer(is_correct)) {
        populate_single_note_trainer();
    } else {
        let next_button = document.getElementById("next-chord");
        next_button.classList.remove("deactivated");
    }
}

function select_single_note(elem) {
    if (_SELECTED_NOTE_ELEM !== null) {
        return; // A note has already been selected
    }
    if (!_NOTE_AUDIO_PLAYED) {
        return; // Note audio hasn't been played yet
    }

    const selectedNote = elem.dataset.note;
    update_note_stats(_CORRECT_COLOR, _CORRECT_NOTE, selectedNote);
    update_stats_display();

    // Check if the selected note is correct
    const is_correct = (selectedNote === _CORRECT_NOTE);
    if (is_correct) {
        elem.classList.add("note-correct");
    } else {
        elem.classList.add("note-incorrect");
        if (_CORRECT_NOTE_ELEM) {
            _CORRECT_NOTE_ELEM.classList.add("note-correct");
        }
    }

    _SELECTED_NOTE_ELEM = elem;

    let nextButton = document.getElementById("sn-note-next-button");
    if (nextButton) {
        nextButton.classList.remove("deactivated");
    }

    let doneButton = document.getElementById("sn-note-done-button");
    if (doneButton) {
        doneButton.classList.remove("deactivated");
    }
}

function single_note_done(next) {
    document.getElementById("single-note-trainer").classList.remove("visible");
    document.getElementById("single-note-selector-container").classList.remove(_CORRECT_COLOR);
    let next_button = document.getElementById("next-chord");
    next_button.classList.remove("deactivated");
    let sn_next_button = document.getElementById("sn-note-next-button");
    sn_next_button.classList.add("deactivated");
    let sn_done_button = document.getElementById("sn-note-done-button");
    sn_done_button.classList.add("deactivated");

    _CORRECT_NOTE_ELEM.classList.remove("note-correct");
    _SELECTED_NOTE_ELEM.classList.remove("note-incorrect");
    if (next) {
        next_audio();
    }
}

function set_played_after(delay) {
    setTimeout(() => {
        _AUDIO_PLAYED = true;
    },
    delay
    );
}

function set_note_played_after(delay) {
    setTimeout(() => {
        _NOTE_AUDIO_PLAYED = true;
    },
    delay
    );
}

// Standard Normal variate using Box-Muller transform.
function play_chord_tone(chord_or_notes, duration) {
    let chord;
    if (CHORDS_TONE.hasOwnProperty(chord_or_notes)) {
        chord = CHORDS_TONE[chord_or_notes];
    } else {
        chord = chord_or_notes;
    }

    if (duration === null) {
        duration = random_duration();
    }
    Tone.loaded().then(() => {
        get_sampler(STATE.current_instrument).triggerAttackRelease(chord, duration);
    });
}

function play_audio() {
    if (document.getElementById("play-button").classList.contains("deactivated")) {
        return;
    }

    let [chord, duration] = _CURRENT_AUDIO;

    if (isNaN(duration)) {
        // If the duration is not known, default to a relatively low value.
        duration = 0.8;
    }
    set_played_after(duration * 0.8);
    play_chord(chord, duration);
}

function play_single_note_audio() {
    let [note, duration] = _CURRENT_NOTE_AUDIO;

    set_note_played_after(duration * 0.8);
    play_chord_tone([note], duration);
}

function play_chord_files(color) {
    const audio_files = get_audio_files();
    const audio_file = random_elem(audio_files["mp3"].get(color));
    audio_file_elem(audio_file).play();
}

function play_chord(color, duration=null) {
    if (color.play !== undefined) {
        color.play();
    } else if (use_legacy(color)) {
        play_chord_files(color);
    } else {
        play_chord_tone(color, duration);
    }
}

function next_audio() {
    let next_button = document.getElementById("next-chord");
    if (next_button.classList.contains("deactivated")) {
        return;
    }
    if (_CHORDS_ON && get_current_profile().reveal_chord_mode === "after_guess") {
        document.getElementById("flag-holder").classList.remove("chord-notes");
    }
    populate_audio();
    play_audio();

    next_button.classList.add("deactivated");
}

function populate_single_note_trainer() {
    document.getElementById("single-note-trainer").classList.add("visible");
    const singleNoteContainer = document.getElementById("single-note-selector-container");

    // Select elements with data-note matching any note in the array
    let chord_notes = CHORDS_TONE[_CORRECT_COLOR];
    const chord_note_elems = singleNoteContainer.querySelectorAll(chord_notes.map(note => `[data-note="${note}"]`).join(', '));
    const other_note_elems = singleNoteContainer.querySelectorAll(`[data-note]:not(${chord_notes.map(note => `[data-note="${note}"]`).join(', ')})`);

    chord_note_elems.forEach(elem => elem.classList.add("visible"));
    other_note_elems.forEach(elem => elem.classList.remove("visible"));
    singleNoteContainer.classList.add(_CORRECT_COLOR);

    // Randomly select one note as the correct note
    _CORRECT_NOTE = chord_notes[Math.floor(Math.random() * chord_notes.length)];
    _CURRENT_NOTE_AUDIO = [_CORRECT_NOTE, random_duration()];
    _CORRECT_NOTE_ELEM = singleNoteContainer.querySelector(`div[data-note="${_CORRECT_NOTE}"]`);

    // Reset state
    _NOTE_AUDIO_PLAYED = false;
    _SELECTED_NOTE_ELEM = null;

    // Play the correct note after 0.5 seconds
    setTimeout(() => {
        play_single_note_audio();
        _NOTE_AUDIO_PLAYED = true;
    }, 500);
}

function should_load_single_note_trainer(is_correct) {
    // Check settings to determine whether the single note trainer should
    // be loaded for this level and color.
    const single_note_mode = get_current_profile().single_note_mode;
    const single_note_correctness_mode = get_current_profile().single_note_correctness_mode;

    if ((single_note_correctness_mode == "only_correct" && !is_correct) ||
        (single_note_correctness_mode == "only_incorrect" && is_correct)) {
        return false;
    }

    if (single_note_mode === "always") {
        return true;
    } else if (single_note_mode === "never") {
        return false;
    } else if (is_black_level()) {
        return (single_note_mode === "all_on_black" ||
            (single_note_mode === "white_only_on_black" && !is_black_chord()));
    } else {
        return false;
    }
}

function preload_audio(color) {
    get_current_sampler();
    if (use_legacy(color)) {
        for (const audio_file of get_audio_files()["mp3"]) {
            audio_file_elem(audio_file);
        }
    }
}

function populate_audio() {
    // Choose a color at random
    select_new_color();

    if (!use_legacy(_CORRECT_COLOR)) {
        _CURRENT_AUDIO = [_CORRECT_COLOR, random_duration()];

    } else {
        const audio_files = get_audio_files();

        let new_audio_file = random_elem(audio_files.mp3.get(_CORRECT_COLOR));
        const af_elem = audio_file_elem(new_audio_file);
        _CURRENT_AUDIO = [af_elem, af_elem.duration];
    }

    let play_button = document.getElementById("play-button");
    play_button.classList.remove("deactivated");
    _AUDIO_PLAYED = false;
}


function retrieve_saved_stats() {
    // We don't want the statistics from a different selected chord level
    // or profile to carry over when we change chords or profiles, so when
    // making one of these changes, call `reset_stats(false)`, then update
    // the STATE object to the new state, then call this function to restore
    // any recent incomplete sessions.
    let current_history = get_current_session_history();
    if (current_history !== undefined && current_history.length > 0) {
        const last_session = current_history[current_history.length - 1];
        if (!last_session.done) {
            get_current_profile().stats = current_history.pop();
            if (!is_recent(last_session.updated_time)) {
                reset_stats(true);
            }
        }
    }
    update_stats_display();
}

function change_instrument(to) {
    let instrument_selector = document.getElementById("instrument-selector");

    if (to !== undefined) {
        instrument_selector.value = to;
    }

    console.log("Changing current instrument from " + STATE.current_instrument + " to " + instrument_selector.value);
    if (STATE.current_instrument !== instrument_selector.value) {
        STATE.current_instrument = instrument_selector.value;

        const current_profile = get_current_profile();
        current_profile.current_instrument = instrument_selector.value;
    }

    populate_audio();
    save_state();

    if (use_legacy()) {
        // Pre-download chord MP3s
        for (const color of _COLORS) {
            preload_audio(color);
        }
    }
}

function is_black_level(level) {
    if (level === undefined) {
        level = get_selected_colors().length;
    }
    return level > FIRST_BLACK_INDEX;
}

function is_black_chord(chord) {
    if (chord === undefined) {
        chord = _CORRECT_COLOR;
    }

    return get_selected_colors().indexOf(chord) >= FIRST_BLACK_INDEX;
}

function change_selector(to) {
    let chord_selector = document.getElementById("chord-selector");

    console.log("Changing current chord from " + STATE.current_chord +
        " to " + chord_selector.value);
    if (to !== undefined) {
        chord_selector.value = to;
    }

    const current_profile = get_current_profile();
    if (STATE.current_chord !== chord_selector.value) {
        reset_stats(false);
        STATE.current_chord = chord_selector.value;

        current_profile.current_chord = chord_selector.value;
        current_profile.stats.current_chord = current_profile.current_chord;

        retrieve_saved_stats();
    }

    _COLORS = null;
    _CHORDS_ON = (current_profile.show_chord_mode === "always"
        || (is_black_level() && current_profile.show_chord_mode === "black_only"));

    populate_flags();
    populate_audio();

    save_state();

    // Pre-download chord MP3s
    for (const color of _COLORS) {
        preload_audio(color);
    }
}

function reset_local_storage() {
    // Not exposed at the moment, useful for debugging.
    localStorage.removeItem(STATE_KEY);
    localStorage.removeItem(SESSION_HISTORY_KEY);
}

function reset_stats(done = true) {
    get_current_profile().stats["done"] = done;
    if (!done || (get_current_profile().stats.identifications > 0)) {
        save_session_history();
    }
    if (_PERSIST_REACTION_FACE_ENABLED && done) {
        reset_cat_emoji();
        _PERSIST_REACTION_FACE_ENABLED = false;
        _EMOJI_LOCK = false;
    }
    get_current_profile().stats = new_stats();
    _CURRENT_COEFFICIENTS = null; // Trigger re-calculation of weights.
    save_state();
    update_stats_display();
    populate_audio();
}

function get_session_history() {
    let history = _SESSION_HISTORY;
    if (history === null) {
        history = localStorage.getObject(SESSION_HISTORY_KEY);
    }
    // If the history is unset or empty, we'll create a new object. If it's an
    // array it's from before the format change; since this was never used or
    // exposed before, we can just discard it.  If it's an array, we need to
    // upgrade it. The session history will be moved into "Legacy User".
    if (history === null || history.length == 0 || Array.isArray(history)) {
        history = {};
    }

    _SESSION_HISTORY = history;

    return history;
}

function get_current_target_number() {
    let target_number = get_current_profile().target_number;
    if (target_number === undefined) {
        target_number = _DEFAULT_TARGET_NUMBER;
        get_current_profile().target_number = target_number;
    }

    return target_number;
}

function is_completed_session(session) {
    return session.identifications >= Math.min(get_current_target_number(), 25);
}

function get_current_session_history() {
    let full_history = get_session_history();
    const profile_id = get_current_profile()["id"];
    let histories = full_history[profile_id];
    if (histories === undefined) {
        histories = {};
        full_history[profile_id] = histories;
    }

    let history = histories[STATE.current_chord];
    if (history === undefined) {
        history = [];
        histories[STATE.current_chord] = history;
    }

    return history;
}

function pop_latest_session_history() {
    get_current_session_history();
    const profile_id = get_current_profile()["id"];

    return get_session_history()[profile_id][STATE.current_chord].pop();
}

function save_session_history() {
    let session_history = get_session_history();
    const profile_id = get_current_profile()["id"];

    let current_session_history = session_history[profile_id];
    if (current_session_history === undefined) {
        current_session_history = {};
    }

    const chord = STATE.current_chord;
    let chord_history = current_session_history[chord]
    if (chord_history === undefined) {
        chord_history = [];
        current_session_history[chord] = chord_history;
    }

    const current_stats = get_current_profile().stats;
    const last_session = chord_history[chord_history.length - 1];
    if (last_session === undefined || (current_stats.start_time !== last_session.start_time)) {
        chord_history.push(get_current_profile().stats);
    }

    session_history[profile_id] = current_session_history;
    localStorage.setObject(SESSION_HISTORY_KEY, session_history);
}

function save_state() {
    localStorage.setObject(STATE_KEY, STATE);
}

function initialize_profile_defaults(profile) {
    function initialize(val, default_value) {
        if (profile[val] === undefined) {
            profile[val] = default_value;
        }
    }

    const profile_defaults = {
        show_chord_mode: _DEFAULT_SHOW_CHORD_MODE,
        reveal_chord_mode: _DEFAULT_REVEAL_CHORD_MODE,
        chord_display_mode: _DEFAULT_CHORD_DISPLAY_MODE,
        single_note_mode: _DEFAULT_SINGLE_NOTE_MODE,
        single_note_correctness_mode: _DEFAULT_SINGLE_NOTE_CORRECTNESS_MODE,
        persist_reaction_face: _DEFAULT_PERSIST_REACTION_FACE,
    }

    for (const [val, default_val] of Object.entries(profile_defaults)) {
        initialize(val, default_val);
    }
}

function load_state() {
    let state = localStorage.getObject(STATE_KEY);
    if (state === null) {
        let new_profiles = {};
        new_profiles[_GUEST_USER_ID] = new_profile("Guest", "fa-user", _GUEST_USER_ID);
        state = {
            profiles: new_profiles,
            current_chord: _DEFAULT_CHORD,
        }
    } else if (state["profiles"] === undefined) {
        // Need to convert old-style state into profile-based state
        let new_profiles = {};
        new_profiles[_LEGACY_USER_ID] = new_profile("Legacy User", "fa-user", _LEGACY_USER_ID);
        new_profiles[_GUEST_USER_ID] = new_profile("Guest", "fa-user", _GUEST_USER_ID);
        const updated_state = {
            profiles: new_profiles,
            current_chord: state["current_chord"],
        }

        updated_state["profiles"][_LEGACY_USER_ID]["stats"] = state["stats"];
        state = updated_state;
    }

    if (state["current_profile"] === undefined || state["current_profile"] === null) {
        state["current_profile"] = _GUEST_USER_ID;
    }

    if (state["changelog_last_read_date"] === undefined) {
        state["changelog_last_read_date"] = null;
    }

    if (state["suppress_changelog_notifications"] === undefined) {
        state["suppress_changelog_notifications"] = false;
    }

    for (let profile of Object.values(state.profiles)) {
        initialize_profile_defaults(profile);
    }

    STATE = state;
}

function new_profile_from_values(values) {
    return new_profile(
        values.name,
        values.icon,
        values.id,
        parseInt(values.target_number),
        values.show_chord_mode,
        values.reveal_chord_mode,
        values.chord_display_mode,
        values.single_note_mode,
        values.single_note_correctness_mode,
        values.persist_reaction_face,
    );
}

function new_profile(name, icon, id, target_number=_DEFAULT_TARGET_NUMBER, show_chord_mode=_DEFAULT_SHOW_CHORD_MODE, reveal_chord_mode=_DEFAULT_REVEAL_CHORD_MODE, chord_display_mode=_DEFAULT_CHORD_DISPLAY_MODE, single_note_mode=_DEFAULT_SINGLE_NOTE_MODE, single_note_correctness_mode=_DEFAULT_SINGLE_NOTE_CORRECTNESS_MODE, persist_reaction_face=_DEFAULT_PERSIST_REACTION_FACE) {
    if (id === undefined || id === null) {
        id = _GUEST_USER_ID + 1;
        while (id in STATE["profiles"]) {
            id++;
        }
    }

    return {
        id: id,
        name: name,
        icon: icon,
        target_number: target_number,
        show_chord_mode: show_chord_mode,
        reveal_chord_mode: reveal_chord_mode,
        chord_display_mode: chord_display_mode,
        single_note_mode: single_note_mode,
        single_note_correctness_mode: single_note_correctness_mode,
        persist_reaction_face: persist_reaction_face,
        settings_updated_time: get_current_timestamp(),
        stats: new_stats(),
        current_chord: _DEFAULT_CHORD,
        current_instrument: _DEFAULT_INSTRUMENT,
    }
}

function toggle_expansion_bar() {
    let menu = document.getElementById("menu-container");
    menu.classList.toggle("visible");
}

function is_visible_infobox(ibox_elem) {
    return ibox_elem === _CURRENT_INFOBOX;
}

function toggle_visibility(ibox_elem) {
    if (is_visible_infobox(ibox_elem)) {
        _CURRENT_INFOBOX = null;
        ibox_elem.classList.remove("visible");
    } else {
        if (_CURRENT_INFOBOX !== null) {
            toggle_visibility(_CURRENT_INFOBOX);
        }

        ibox_elem.classList.add("visible");
        _CURRENT_INFOBOX = ibox_elem;
    }
}

// Weeks in the statistics view run Monday through Sunday, as in ISO 8601
// (whose date format the view also uses); 0 would start them on Sunday.
const _STATS_WEEK_START_DAY = 1;
const _WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

let _STATS_PERIOD_KIND = "day";
let _STATS_PERIOD_DATE = null;

function add_days(date, days) {
    // Calendar arithmetic rather than multiples of 24 hours, so that the
    // result is still local midnight across a daylight saving change.
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function start_of_day(date) {
    return add_days(date, 0);
}

function start_of_week(date) {
    return add_days(date, -((date.getDay() - _STATS_WEEK_START_DAY + 7) % 7));
}

function get_stats_period(kind, date) {
    // Periods are half-open intervals [start, end) in local time; "all" has
    // no bounds.
    if (kind === "all") {
        return { kind: kind, start: null, end: null };
    }

    const start = (kind === "week") ? start_of_week(date) : start_of_day(date);
    return { kind: kind, start: start, end: add_days(start, (kind === "week") ? 7 : 1) };
}

function count_or_zero(value) {
    // Stored history goes back years and through several formats, so any
    // tally read from it may be missing or malformed.
    const number = Number(value);
    return (Number.isFinite(number) && number > 0) ? number : 0;
}

function get_session_date(session) {
    for (const timestamp of [session.start_time, session.updated_time]) {
        if (Number.isFinite(timestamp) && timestamp > 0) {
            return new Date(timestamp * 1000);
        }
    }

    return null;
}

function is_in_stats_period(session, period) {
    if (period.start === null) {
        return true;
    }

    const date = get_session_date(session);
    return date !== null && date >= period.start && date < period.end;
}

function get_stats_sessions() {
    // All sessions with at least one identification for the current profile,
    // most recent first. This only reads the stored history.
    const profile_history = get_session_history()[STATE.current_profile];
    let sessions = [];
    if (profile_history !== null && typeof profile_history === "object") {
        for (const chord_history of Object.values(profile_history)) {
            if (!Array.isArray(chord_history)) {
                continue;
            }

            for (const session of chord_history) {
                if (session !== null && typeof session === "object" &&
                    count_or_zero(session.identifications) > 0) {
                    sessions.push(session);
                }
            }
        }
    }

    // The session in progress is only sometimes in the history already.
    const current = get_current_profile().stats;
    if (current !== undefined && count_or_zero(current.identifications) > 0 &&
        !sessions.some((session) => session === current ||
            (session.start_time === current.start_time &&
             session.current_chord === current.current_chord))) {
        sessions.push(current);
    }

    sessions.sort((a, b) => count_or_zero(b.updated_time) - count_or_zero(a.updated_time));
    return sessions;
}

function add_confusion_matrix(target, matrix) {
    // Adds the counts in `matrix` (chord played → chord chosen → count) to
    // `target`, returning how many identifications were added.
    let added = 0;
    if (matrix === null || typeof matrix !== "object") {
        return added;
    }

    for (const [played, row] of Object.entries(matrix)) {
        if (!Object.hasOwn(CHORDS_TONE, played) || row === null || typeof row !== "object") {
            continue;
        }

        for (const [chosen, value] of Object.entries(row)) {
            const count = count_or_zero(value);
            if (!Object.hasOwn(CHORDS_TONE, chosen) || count === 0) {
                continue;
            }

            if (target[played] === undefined) {
                target[played] = {};
            }
            target[played][chosen] = (target[played][chosen] || 0) + count;
            added += count;
        }
    }

    return added;
}

function summarize_sessions(sessions) {
    // Sessions at different levels have different chords available, so the
    // merged matrix covers every chord that was available in any of them.
    const chord_names = Object.keys(CHORDS_TONE);
    let summary = {
        sessions: sessions.length,
        completed: 0,
        days: 0,
        correct: 0,
        identifications: 0,
        notes_correct: 0,
        notes_identifications: 0,
        matrix: {},
        matrix_identifications: 0,
        chords: [],
    };
    let top_level = -1;
    let days = new Set();

    for (const session of sessions) {
        summary.correct += count_or_zero(session.correct);
        summary.identifications += count_or_zero(session.identifications);
        if (is_completed_session(session)) {
            summary.completed++;
        }

        if (session.notes !== null && typeof session.notes === "object") {
            summary.notes_correct += count_or_zero(session.notes.correct);
            summary.notes_identifications += count_or_zero(session.notes.identifications);
        }

        const date = get_session_date(session);
        if (date !== null) {
            days.add(start_of_day(date).getTime());
        }

        summary.matrix_identifications += add_confusion_matrix(
            summary.matrix, session.confusion_matrix);
        top_level = Math.max(top_level, chord_names.indexOf(session.current_chord));
    }

    let seen = new Set(Object.keys(summary.matrix));
    for (const row of Object.values(summary.matrix)) {
        for (const chosen of Object.keys(row)) {
            seen.add(chosen);
        }
    }

    summary.days = days.size;
    summary.chords = chord_names.filter((chord, i) => i <= top_level || seen.has(chord));
    return summary;
}

function format_tally(correct, identifications) {
    return correct + " / " + identifications + " (" +
        calculate_percentage(correct, identifications).toFixed(1) + "%)";
}

function format_session_count(count) {
    return count + ((count === 1) ? " session" : " sessions");
}

function format_stats_period_label(period, now) {
    if (period.kind === "all") {
        return "All time";
    }

    const current = get_stats_period(period.kind, now);
    const previous = get_stats_period(period.kind, add_days(current.start, -1));
    if (period.kind === "day") {
        if (period.start.getTime() === current.start.getTime()) {
            return "Today";
        } else if (period.start.getTime() === previous.start.getTime()) {
            return "Yesterday";
        }
        return _WEEKDAY_NAMES[period.start.getDay()] + " " + format_date(period.start);
    }

    if (period.start.getTime() === current.start.getTime()) {
        return "This week";
    } else if (period.start.getTime() === previous.start.getTime()) {
        return "Last week";
    }
    return format_date(period.start) + " – " + format_date(add_days(period.end, -1));
}

function get_adjacent_stats_period(sessions, period, direction, now) {
    // The nearest period in the given direction that has any sessions, so
    // that stepping skips over stretches with no practice. Stepping forward
    // always ends at the current period, even when that is empty.
    if (period.kind === "all") {
        return null;
    }

    let nearest = null;
    for (const session of sessions) {
        const date = get_session_date(session);
        if (date === null) {
            continue;
        }

        if (direction < 0 && date < period.start && (nearest === null || date > nearest)) {
            nearest = date;
        } else if (direction > 0 && date >= period.end && (nearest === null || date < nearest)) {
            nearest = date;
        }
    }

    if (nearest !== null) {
        return get_stats_period(period.kind, nearest);
    }

    const current = get_stats_period(period.kind, now);
    if (direction > 0 && current.start > period.start) {
        return current;
    }

    return null;
}

function create_stats_element(tag, class_name, text) {
    let elem = document.createElement(tag);
    if (class_name) {
        elem.className = class_name;
    }
    if (text !== undefined) {
        elem.textContent = text;
    }
    return elem;
}

function create_chord_swatch(chord) {
    let swatch = create_stats_element("div", "matrix-swatch " + chord);
    swatch.title = CHORD_DISPLAY_NAMES[chord];
    swatch.setAttribute("role", "img");
    swatch.setAttribute("aria-label", CHORD_DISPLAY_NAMES[chord]);
    return swatch;
}

function create_confusion_matrix(summary) {
    // Rows are the chord that was played, columns the chord that was chosen.
    let container = create_stats_element("div", "confusion-matrix-container");
    if (summary.matrix_identifications === 0) {
        container.appendChild(create_stats_element("div", "stats-note",
            "No record of which chords were chosen."));
        return container;
    }

    let scroller = create_stats_element("div", "confusion-matrix-scroller");
    let table = create_stats_element("table", "confusion-matrix");
    table.setAttribute("aria-label", "Chord chosen (columns) for each chord played (rows)");

    let head_row = document.createElement("tr");
    head_row.appendChild(document.createElement("td"));
    for (const chord of summary.chords) {
        let cell = document.createElement("th");
        cell.scope = "col";
        cell.dataset.chosen = chord;
        cell.appendChild(create_chord_swatch(chord));
        head_row.appendChild(cell);
    }
    let accuracy_head = create_stats_element("th", "matrix-accuracy", "%");
    accuracy_head.scope = "col";
    accuracy_head.title = "Percent correct";
    head_row.appendChild(accuracy_head);
    let head = document.createElement("thead");
    head.appendChild(head_row);
    table.appendChild(head);

    let body = document.createElement("tbody");
    for (const played of summary.chords) {
        const counts = summary.matrix[played] || {};
        const total = summary.chords.reduce((acc, chord) => acc + (counts[chord] || 0), 0);

        let row = document.createElement("tr");
        row.dataset.played = played;
        let row_head = document.createElement("th");
        row_head.scope = "row";
        row_head.appendChild(create_chord_swatch(played));
        row.appendChild(row_head);

        for (const chosen of summary.chords) {
            const count = counts[chosen] || 0;
            let cell = document.createElement("td");
            cell.dataset.chosen = chosen;
            if (count > 0) {
                cell.textContent = count;
                cell.title = CHORD_DISPLAY_NAMES[played] + " played, " +
                    CHORD_DISPLAY_NAMES[chosen] + " chosen: " + count;
                if (played === chosen) {
                    cell.classList.add("matrix-correct");
                } else {
                    cell.classList.add("matrix-confused");
                    cell.style.setProperty("--confusion-share", (count / total).toFixed(3));
                }
            } else if (played === chosen) {
                cell.classList.add("matrix-diagonal");
            }
            row.appendChild(cell);
        }

        row.appendChild(create_stats_element("td", "matrix-accuracy",
            (total > 0) ? Math.round(100 * (counts[played] || 0) / total) : "–"));
        body.appendChild(row);
    }
    table.appendChild(body);
    scroller.appendChild(table);
    container.appendChild(scroller);
    container.appendChild(create_stats_element("div", "stats-note",
        "Rows: chord played. Columns: chord chosen."));

    if (summary.matrix_identifications < summary.identifications) {
        container.appendChild(create_stats_element("div", "stats-note",
            "Covers " + summary.matrix_identifications + " of " + summary.identifications +
            " answers; the rest have no record of which chord was chosen."));
    }

    return container;
}

function toggle_session_detail(item, session) {
    // The matrix for a session is only built the first time it is opened;
    // "all time" can list thousands of sessions.
    let detail = item.querySelector(".stats-history-detail");
    if (detail === null) {
        detail = create_stats_element("div", "stats-history-detail");
        detail.appendChild(create_confusion_matrix(summarize_sessions([session])));
        item.appendChild(detail);
    }

    const expanded = item.classList.toggle("expanded");
    item.querySelector(".stats-detail-toggle").setAttribute("aria-expanded", expanded);
}

function create_session_history_item(session) {
    const correct = count_or_zero(session.correct);
    const identifications = count_or_zero(session.identifications);
    const percentage = calculate_percentage(correct, identifications);
    const date = get_session_date(session);

    let div = create_stats_element("div", "stats-history-item");

    let color = create_stats_element("div", "stats-color");
    if (Object.hasOwn(CHORDS_TONE, session.current_chord)) {
        color.classList.add(session.current_chord);
        color.title = "Level: " + CHORD_DISPLAY_NAMES[session.current_chord];
    }
    div.appendChild(color);

    div.appendChild(create_stats_element("div", "stats-date",
        (date !== null) ? format_datetime(date, false) : "Unknown date"));

    let stats = create_stats_element("div", "session-stats");
    stats.appendChild(create_stats_element("div", "", format_tally(correct, identifications)));
    if (session.notes && count_or_zero(session.notes.identifications) > 0) {
        stats.appendChild(create_stats_element("div", "sn-session-stats",
            "♪ " + format_tally(count_or_zero(session.notes.correct),
                                count_or_zero(session.notes.identifications))));
    }
    div.appendChild(stats);

    div.appendChild(create_stats_element("div", "session-emoji",
        get_cat_emoji(calculate_neutral_level(percentage))));

    let toggle = create_stats_element("button", "stats-detail-toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-label", "Show which chords were confused");
    toggle.setAttribute("aria-expanded", "false");
    toggle.appendChild(create_stats_element("i", "fa fa-chevron-down"));
    div.appendChild(toggle);

    // Clicking anywhere on the row toggles the detail; the button is there
    // for keyboards and screen readers, and its clicks bubble up to here.
    div.onclick = function(event) {
        if (event.target.closest(".stats-history-detail") === null) {
            toggle_session_detail(div, session);
        }
    };

    return div;
}

function populate_stats_summary(summary) {
    let summary_elem = document.getElementById("stats-period-summary");
    summary_elem.replaceChildren();

    function add_row(label, value, class_name) {
        summary_elem.appendChild(create_stats_element("div", "stats-summary-label", label));
        summary_elem.appendChild(
            create_stats_element("div", "stats-summary-value " + class_name, value));
    }

    let sessions_text = String(summary.sessions);
    if (summary.sessions > 0) {
        sessions_text += " (" + summary.completed + " completed)";
    }
    if (summary.days > 1) {
        sessions_text += " on " + summary.days + " days";
    }
    add_row("Sessions", sessions_text, "stats-summary-sessions");

    if (summary.identifications > 0) {
        add_row("Chords", format_tally(summary.correct, summary.identifications),
            "stats-summary-chords");
    }
    if (summary.notes_identifications > 0) {
        add_row("♪ Notes", format_tally(summary.notes_correct, summary.notes_identifications),
            "stats-summary-notes");
    }
}

function populate_stats_history_modal() {
    const now = get_current_date();
    if (_STATS_PERIOD_DATE === null) {
        _STATS_PERIOD_DATE = now;
    }

    const sessions = get_stats_sessions();
    const period = get_stats_period(_STATS_PERIOD_KIND, _STATS_PERIOD_DATE);
    const period_sessions = sessions.filter((session) => is_in_stats_period(session, period));
    const summary = summarize_sessions(period_sessions);

    const today = get_stats_period("day", now);
    const completed_today = sessions.filter(
        (session) => is_in_stats_period(session, today) && is_completed_session(session)).length;
    document.getElementById("stats-today").textContent =
        "Today: " + format_session_count(completed_today) + " completed";

    for (const kind of ["day", "week", "all"]) {
        let button = document.getElementById("stats-period-" + kind);
        button.classList.toggle("selected", kind === period.kind);
        button.setAttribute("aria-pressed", kind === period.kind);
    }

    document.getElementById("stats-period-nav").classList.toggle("hidden", period.kind === "all");
    document.getElementById("stats-period-label").textContent =
        format_stats_period_label(period, now);
    document.getElementById("stats-period-previous").disabled =
        get_adjacent_stats_period(sessions, period, -1, now) === null;
    document.getElementById("stats-period-next").disabled =
        get_adjacent_stats_period(sessions, period, 1, now) === null;

    populate_stats_summary(summary);

    let matrix_elem = document.getElementById("stats-period-matrix");
    matrix_elem.replaceChildren();
    if (summary.identifications > 0) {
        matrix_elem.appendChild(create_confusion_matrix(summary));
    }

    let list_elem = document.getElementById("stats-history-list");
    list_elem.replaceChildren(...period_sessions.map(create_session_history_item));
}

function set_stats_period_kind(kind) {
    _STATS_PERIOD_KIND = kind;
    populate_stats_history_modal();
}

function step_stats_period(direction) {
    const period = get_stats_period(_STATS_PERIOD_KIND, _STATS_PERIOD_DATE);
    const adjacent = get_adjacent_stats_period(
        get_stats_sessions(), period, direction, get_current_date());
    if (adjacent !== null) {
        _STATS_PERIOD_DATE = adjacent.start;
        populate_stats_history_modal();
    }
}

function clear_profile_pulldown() {
    Array.from(document.getElementsByClassName("pulldown-profile")).forEach((elem) => elem.remove());
}

function _make_profile_click_handler(elem, profile) {
    document.addEventListener("click", function(event) {
        if (!(elem.contains(event.target))) {
            return;
        }

        set_current_profile(profile);

        toggle_profile_visibility();
    });
}

function add_profile_pulldown_element(profile) {
    if (_PROFILE_CONTAINER === null) {
        _PROFILE_CONTAINER = document.getElementById("profile-container");
    }

    let pulldownContainer = _PROFILE_CONTAINER;

    let divElem = document.createElement("div");
    divElem.classList.add("pulldown-item");
    divElem.classList.add("pulldown-profile");
    divElem.dataset.profileId = profile["id"];
    _make_profile_click_handler(divElem, profile);
    pulldownContainer.insertBefore(divElem, pulldownContainer.lastElementChild);

    let iconElem = document.createElement("i");
    iconElem.classList.add("profile-icon");
    iconElem.classList.add("fa");
    iconElem.classList.add("fa-solid");
    iconElem.classList.add(profile["icon"]);
    divElem.appendChild(iconElem);

    let spanElem = document.createElement("span");
    spanElem.classList.add("profile-name");
    spanElem.textContent = profile["name"];
    divElem.appendChild(spanElem);
}

function populate_profile_pulldown() {
    if (STATE === null) {
        return;
    }

    // Remove all existing pulldown items
    clear_profile_pulldown();

    for (const profile of Object.values(STATE["profiles"])) {
        // We want to add the Guest user at the very end
        if (profile.id === _GUEST_USER_ID) {
            continue;
        }
        add_profile_pulldown_element(profile);
    }

    add_profile_pulldown_element(STATE.profiles[_GUEST_USER_ID]);
}

function get_current_profile() {
    let current_profile = STATE["current_profile"];
    if (!STATE["profiles"].hasOwnProperty(current_profile)) {
        // If we're in an illegal state where we are stuck as a deleted
        // profile, fall back to being the guest profile.
        current_profile = _GUEST_USER_ID;
        STATE["current_profile"] = current_profile;
        set_current_profile(STATE[current_profile]);
    }
    return STATE["profiles"][current_profile];
}

function select_new_profile(elem) {
    const id = elem.dataset.profileId;
    STATE["current_profile"] = id;
    set_current_profile(STATE["profiles"][id]);
}

function open_profile_adder() {
    console.log("Creating new profile");

    toggle_profile_visibility();
    toggle_profile_settings_visibility(false);
    clear_profile_dialog();
    let profile_container = document.getElementById("profile-info-container");

    for (var elem of profile_container.querySelectorAll("button.add-button")) {
        elem.classList.add("visible");
    }

    document.getElementById("profile_name_setting").disabled = false;

    let target_number_elem = document.getElementById("target_number_setting");
    target_number_elem.value = _DEFAULT_TARGET_NUMBER;
}

function close_profile_adder() {
    console.log("Closing profile adder");
    toggle_profile_settings_visibility();
    clear_profile_dialog();
}

function add_profile() {
    let new_profile_values = get_profile_settings();
    let name_taken = is_profile_name_taken(new_profile_values.name);
    let target_num_valid = valid_int(new_profile_values.target_number);

    if (new_profile_values.icon === null || new_profile_values.name === "") {
        alert("Must specify a profile name and icon.")
    } else if (name_taken) {
        alert("A profile with the name " + new_profile_values.name + " already  exists.");
    } else if (!target_num_valid) {
        alert("Target number must be a valid integer, got " + new_profile_values.target_number);
    } else {
        const profile = new_profile_from_values(new_profile_values);
        STATE.profiles[profile.id] = profile;
        save_state();
        populate_profile_pulldown();
        close_profile_adder();
        set_current_profile(profile);
    }
}

function get_checked_icon_selector_setting_elem() {
    const profile_name_element = document.getElementById("profile-info-container");
    for (const elem of profile_name_element.querySelectorAll("input[name='profile_icon_selector']")) {
        if (elem.checked) {
            return elem;
        }
    }

    return null;
}

function is_profile_name_taken(profile_name) {
    let name_taken = false;
    for (const profile of Object.values(STATE.profiles)) {
        if (profile.name.toLowerCase() === profile_name.toLowerCase()) {
            name_taken = true;
        }
    }

    return name_taken;
}

function valid_int(s) {
    return parseInt(s) == s;
}

function get_profile_settings() {
    let profile_container = document.getElementById("profile-info-container");

    const profile_name_element = document.getElementById("profile_name_setting");
    const profile_name = profile_name_element.value;

    let profile_icon = null;
    let checked_icon_elem = get_checked_icon_selector_setting_elem();
    if (checked_icon_elem !== null) {
        profile_icon = checked_icon_elem.value;
    }

    let id = JSON.parse(profile_container.dataset.id);

    const show_chord_elem = document.getElementById("show-chord-name-mode-selector");
    const show_chord_mode = show_chord_elem.value;

    const reveal_chord_mode_elem = document.getElementById("chord-reveal-mode-selector");
    const reveal_chord_mode = reveal_chord_mode_elem.value;


    const chord_display_mode_elem = document.getElementById("chord-name-display-mode-selector");
    const chord_display_mode = chord_display_mode_elem.value;

    const single_note_mode_elem = document.getElementById("single-note-trainer-mode-selector");
    const single_note_mode = single_note_mode_elem.value;

    const single_note_correctness_mode_elem = document.getElementById("single-note-trainer-correctness-mode-selector");
    const single_note_correctness_mode = single_note_correctness_mode_elem.value;

    const target_number_elem = document.getElementById("target_number_setting");
    let target_number = target_number_elem.value;

    const persist_reaction_face_elem = document.getElementById("persist_reaction_face_setting");
    const persist_reaction_face = persist_reaction_face_elem.checked;

    return {
        name: profile_name,
        icon: profile_icon,
        id: id,
        target_number: target_number,
        show_chord_mode: show_chord_mode,
        reveal_chord_mode: reveal_chord_mode,
        chord_display_mode: chord_display_mode,
        single_note_mode: single_note_mode,
        single_note_correctness_mode: single_note_correctness_mode,
        persist_reaction_face: persist_reaction_face,
    }
}

function clear_profile_dialog() {
    let profile_dialog = document.getElementById("profile-info-container");

    // Uncheck the radio button
    let checked_icon_elem = get_checked_icon_selector_setting_elem();
    if (checked_icon_elem !== null) {
        checked_icon_elem.checked = false;
    }

    // Clear all text fields
    for (let elem of profile_dialog.querySelectorAll("input[type='text']")) {
        elem.value = "";
    }

    for (let elem of profile_dialog.querySelectorAll("button.button")) {
        elem.classList.remove("visible");
    }

    let show_chord_name_mode = profile_dialog.querySelector("select#show-chord-name-mode-selector");
    show_chord_name_mode.value = _DEFAULT_SHOW_CHORD_MODE;

    let chord_display_mode_elem = profile_dialog.querySelector("select#chord-name-display-mode-selector");
    chord_display_mode_elem.value = _DEFAULT_CHORD_DISPLAY_MODE;

    let single_note_mode_elem = document.getElementById("single-note-trainer-mode-selector");
    single_note_mode_elem.value = _DEFAULT_SINGLE_NOTE_MODE;

    let single_note_correctness_mode_elem = document.getElementById("single-note-trainer-correctness-mode-selector");
    single_note_correctness_mode_elem.value = _DEFAULT_SINGLE_NOTE_CORRECTNESS_MODE;


    profile_dialog.dataset.id = null;
}

function populate_profile_settings() {
    let profile = get_current_profile();
    console.log("Modifying settings for " + profile["name"]);
    const is_guest = (profile.id === _GUEST_USER_ID);
    clear_profile_dialog();
    let profile_dialog = document.getElementById("profile-info-container");
    for (let elem of profile_dialog.querySelectorAll("button.settings-button")) {
        elem.classList.add("visible");
    }

    let profile_name_elem = document.getElementById("profile_name_setting");
    profile_name_elem.value = profile["name"];

    for (var elem of profile_dialog.querySelectorAll("input[name='profile_icon_selector']")) {
        if (elem.value === profile["icon"]) {
            elem.checked = true;
            break;
        }
    }
    let target_number_elem = document.getElementById("target_number_setting");
    target_number_elem.value = profile.target_number;

    let show_chord_mode_elem = document.getElementById("show-chord-name-mode-selector");
    show_chord_mode_elem.value = profile.show_chord_mode;

    let reveal_chord_mode_elem = document.getElementById("chord-reveal-mode-selector");
    reveal_chord_mode_elem.value = profile.reveal_chord_mode;

    let chord_display_mode_elem = document.getElementById("chord-name-display-mode-selector");
    chord_display_mode_elem.value = profile.chord_display_mode;

    let single_note_mode_elem = document.getElementById("single-note-trainer-mode-selector");
    single_note_mode_elem.value = profile.single_note_mode;

    let single_note_correctness_mode_elem = document.getElementById("single-note-trainer-correctness-mode-selector");
    single_note_correctness_mode_elem.value = profile.single_note_correctness_mode;

    let persist_reaction_face_elem = document.getElementById("persist_reaction_face_setting");
    persist_reaction_face_elem.checked = profile.persist_reaction_face;

    document.getElementById("suppress_changelog_notifications_setting").checked =
        STATE.suppress_changelog_notifications;

    profile_dialog.dataset.id = profile["id"];

    // It is not allowed to delete the guest user or change its name.
    let delete_button_elem = document.getElementById("delete-profile-button");
    if (is_guest) {
        profile_name_elem.disabled = true;
        delete_button_elem.disabled = true;
    } else {
        profile_name_elem.disabled = false;
        delete_button_elem.disabled = false;
    }


}

function submit_profile_changes() {
    const profile_values = get_profile_settings();
    let current_profile = STATE.profiles[profile_values.id];
    if (current_profile.name !== profile_values.name && !is_profile_name_taken(profile_values.name)) {
        alert("The name " + profile_values.name + " is taken, please choose another one.");
        return;
    }

    if (profile_values.icon === null) {
        alert("Must specify an icon!");
        return;
    }

    if (!valid_int(current_profile.target_number)) {
        alert("Must specify a valid target number, got: " + current_profile.target_number);
        return;
    }

    current_profile.name = profile_values.name;
    current_profile.icon = profile_values.icon;
    current_profile.target_number = parseInt(profile_values.target_number);
    current_profile.show_chord_mode = profile_values.show_chord_mode;
    current_profile.reveal_chord_mode = profile_values.reveal_chord_mode;
    current_profile.chord_display_mode = profile_values.chord_display_mode;
    current_profile.single_note_mode = profile_values.single_note_mode;
    current_profile.single_note_correctness_mode = profile_values.single_note_correctness_mode;
    current_profile.persist_reaction_face = profile_values.persist_reaction_face;
    current_profile.settings_updated_time = get_current_timestamp();

    STATE.suppress_changelog_notifications =
        document.getElementById("suppress_changelog_notifications_setting").checked;
    check_changelog_badge();

    save_state();
    populate_profile_pulldown();

    if (profile_values.id === get_current_profile().id) {
        // Do this to update the icon
        set_current_profile(get_current_profile());
    }
    close_profile_adder();
}

function delete_profile() {
    const profile_container = document.getElementById("profile-info-container");
    const profile_id = JSON.parse(profile_container.dataset.id);
    if (profile_id == _GUEST_USER_ID) {
        alert("Deleting the guest user is not allowed.");
        return;
    } else if (confirm("Are you sure you want to delete the profile " + STATE.profiles[profile_id].name + "?")) {
        // Set the current profile to the guest profile
        set_current_profile_by_id(_GUEST_USER_ID);
        delete STATE.profiles[profile_id];
    }

    save_state();
    populate_profile_pulldown();
    close_profile_adder();
}

function populate_profile_ui_elements() {
    const profile = get_current_profile();
    let profileIconElem = document.getElementById("profile-icon");
    if (profileIconElem.dataset.userIcon !== undefined) {
        profileIconElem.classList.remove(profileIconElem.dataset.userIcon);
    }

    const user_icon = profile["icon"];
    profileIconElem.classList.add(user_icon);
    profileIconElem.dataset.userIcon = user_icon;

    let profileNameSpanElem = document.getElementById("profile-text");
    profileNameSpanElem.textContent = profile["name"];
}

function set_chord_display_mode(chord_mode) {
    let use_shapes = true;
    let use_letters = true;
    if (chord_mode == "shapes_only") {
        use_letters = false;
    } else if (chord_mode == "letters_only") {
        use_shapes = false;
    }

    const note_holders = [
        document.getElementById("flag-holder"),
        document.getElementById("single-note-selector-container")
    ];


    for (const holder_elem of note_holders) {
        if (use_shapes) {
            holder_elem.classList.add("use-shapes");
        } else {
            holder_elem.classList.remove("use-shapes");
        }

        if (use_letters) {
            holder_elem.classList.add("use-letters");
        } else {
            holder_elem.classList.remove("use-letters");
        }
    }
}


function set_current_profile_by_id(profile_id) {
    let profile = STATE["profiles"][profile_id];
    return set_current_profile(profile);
}

function set_current_profile(profile) {
    if (profile.id !== get_current_profile().id) {
        // Reset the stats and retrieve any existing sessions
        reset_stats(false);
        STATE.current_profile = profile.id;
        if (_PERSIST_REACTION_FACE_ENABLED && !profile.persist_reaction_face) {
            reset_cat_emoji();
            _PERSIST_REACTION_FACE_ENABLED = false;
            _EMOJI_LOCK = false;
        }
    }

    if (profile.current_chord === undefined) {
        profile.current_chord = _DEFAULT_CHORD;
    }

    if (profile.current_instrument === undefined) {
        profile.current_instrument = _DEFAULT_INSTRUMENT;
    }

    normalize_stats_object(profile.stats); // Account for changes in the stats object format
    populate_profile_ui_elements();
    set_chord_display_mode(profile.chord_display_mode);

    // Instrument must come first
    change_instrument(profile.current_instrument);
    change_selector(profile.current_chord);

    save_state();
}

function populate_infobox_triggers() {
    for (const trigger_id of _INFOBOX_TRIGGER_IDS) {
        _INFOBOX_TRIGGERS.push(document.getElementById(trigger_id));
    }
}

function toggle_profile_visibility() {
    toggle_visibility(document.getElementById("profile-container"));
}

function toggle_trainer_visibility() {
    toggle_visibility(document.getElementById("trainer-infobox"));
    if (!_TRAINER_PRELOADED) {
        for (const color of Object.keys(CHORDS_TONE)) {
            preload_audio(color);
        }
    }
}

function toggle_infobox_visibility() {
    const infobox = document.getElementById("i-infobox");
    const opening = !is_visible_infobox(infobox);
    toggle_visibility(infobox);
    if (opening) {
        requestAnimationFrame(update_changelog_visibility);
    } else {
        update_changelog_visibility();
    }
}

const _CHANGELOG_TRIGGER_CONTAINER_ID = "i-infobox-trigger-container";
const _CHANGELOG_SECTION_ID = "changelog-section";
const _CHANGELOG_SCROLL_CONTENT_ID = "i-infobox-content";
const _CHANGELOG_SCROLL_HINT_ID = "changelog-scroll-hint";

function get_newest_changelog_date() {
    return document.getElementById(_CHANGELOG_TRIGGER_CONTAINER_ID)
        ?.dataset?.newestDate || null;
}

function check_changelog_badge() {
    const newest = get_newest_changelog_date();
    const container = document.getElementById(_CHANGELOG_TRIGGER_CONTAINER_ID);
    if (!newest || STATE.suppress_changelog_notifications) {
        container.classList.remove("has-updates");
        return;
    }
    const last_read = STATE.changelog_last_read_date;
    if (!last_read || last_read < newest) {
        container.classList.add("has-updates");
    } else {
        container.classList.remove("has-updates");
    }
}

function has_unread_changelog() {
    const newest = get_newest_changelog_date();
    if (!newest || STATE.suppress_changelog_notifications) {
        return false;
    }
    return !STATE.changelog_last_read_date ||
        STATE.changelog_last_read_date < newest;
}

function mark_changelog_read() {
    const newest = get_newest_changelog_date();
    if (newest && STATE.changelog_last_read_date !== newest) {
        STATE.changelog_last_read_date = newest;
        save_state();
    }
    document.getElementById(_CHANGELOG_TRIGGER_CONTAINER_ID)
        .classList.remove("has-updates");
}

function update_changelog_visibility() {
    const infobox = document.getElementById("i-infobox");
    const scroll_content = document.getElementById(_CHANGELOG_SCROLL_CONTENT_ID);
    const changelog = document.getElementById(_CHANGELOG_SECTION_ID);
    const scroll_hint = document.getElementById(_CHANGELOG_SCROLL_HINT_ID);
    scroll_hint.classList.remove("visible");

    if (!is_visible_infobox(infobox) || !has_unread_changelog()) {
        return;
    }

    const content_rect = scroll_content.getBoundingClientRect();
    const changelog_rect = changelog.getBoundingClientRect();
    const changelog_is_visible = changelog_rect.top < content_rect.bottom &&
        changelog_rect.bottom > content_rect.top;
    if (changelog_is_visible) {
        mark_changelog_read();
        return;
    }

    const can_scroll_down = scroll_content.scrollTop + scroll_content.clientHeight <
        scroll_content.scrollHeight - 1;
    scroll_hint.classList.toggle("visible", can_scroll_down);
}

function scroll_to_changelog() {
    document.getElementById(_CHANGELOG_SECTION_ID).scrollIntoView({
        behavior: "smooth",
        block: "start",
    });
}

function toggle_stats_history_visibility() {
    _STATS_PERIOD_DATE = get_current_date();
    populate_stats_history_modal();
    toggle_visibility(document.getElementById("stats-history-container"));
}

function toggle_profile_settings_visibility(populate=true) {
    const ibox = document.getElementById("profile-info-container");
    if (ibox.classList.contains("visible")) {
        ibox.classList.remove("visible");
    } else {
        if (populate) {
            populate_profile_settings();
        }
        ibox.classList.add("visible");
    }
}

function toggle_theme_mode() {
    document.body.classList.toggle("colorscheme-dark");
    document.body.classList.toggle("colorscheme-light");
}

function enable_download() {
    if (_DOWNLOAD_ENABLED_CLICKS === -1) {
        return;
    }
    let time_since_last_click = 0;
    if (_DOWNLOAD_ENABLED_LAST_CLICK !== null) {
        time_since_last_click = get_current_timestamp() - _DOWNLOAD_ENABLED_LAST_CLICK;
    }

    if (time_since_last_click > 1.5) {
        _DOWNLOAD_ENABLED_CLICKS = 0;
    }

    if (_DOWNLOAD_ENABLED_CLICKS < 5) {
        _DOWNLOAD_ENABLED_CLICKS++;
        _DOWNLOAD_ENABLED_LAST_CLICK = get_current_timestamp();
        return;
    }


    _DOWNLOAD_ENABLED_CLICKS = -1;

    let elem = document.getElementById("download-link");
    elem.classList.add("visible");
    document.getElementById("upload-link").classList.add("visible");
}

function trigger_easter_egg() {
    if (_EASTER_EGG_ENABLED === true) {
        return;
    }
    let time_since_last_click = 0;
    if (_EASTER_EGG_LAST_CLICK !== null) {
        time_since_last_click = get_current_timestamp() - _EASTER_EGG_LAST_CLICK;
    }

    if (time_since_last_click > 1.5) {
        _EASTER_EGG_LAST_CLICK = 0;
    }

    if (_EASTER_EGG_LAST_CLICK < 5) {
        _EASTER_EGG_LAST_CLICK++;
        _EASTER_EGG_LAST_CLICK = get_current_timestamp();
        return;
    }

    _EASTER_EGG_ENABLED = true;

    let chord_elem = document.getElementById("chord-selector");
    for (var opt_elem of chord_elem.options) {
        if (opt_elem.value === "red") {
            opt_elem.removeAttribute("hidden");
        }
    }
}

function download_state() {
    const state_json = JSON.stringify({
        format_version: 1,
        exported_at: get_current_timestamp(),
        state: STATE,
        history: get_session_history()
    }, null, 2);
    const data = new Blob([state_json]);

    let download_elem = document.createElement("a");
    download_elem.href = URL.createObjectURL(data);
    download_elem.download = "cim_state_" + Math.round(get_current_timestamp()) + ".json"
    download_elem.click();
    download_elem.remove();
}

function open_import_file_picker() {
    document.getElementById("import-file-input").click();
}

function reset_import_dialog() {
    _PENDING_IMPORT = null;
    _IMPORT_PROFILE_PLANS = [];
    _IMPORT_MERGED_STATE = null;
    _IMPORT_MERGED_HISTORY = null;
    _IMPORT_CONFLICTS = [];
    _IMPORT_CONFLICT_INDEX = 0;
    _IMPORT_CHOICE_FOR_ALL = null;

    const file_input = document.getElementById("import-file-input");
    file_input.value = "";
    document.getElementById("import-action-step").hidden = false;
    document.getElementById("import-conflict-step").hidden = true;
    document.getElementById("import-single-profile").hidden = true;
    document.getElementById("import-multiple-profiles").hidden = true;
    document.getElementById("apply-import-choice-to-all").checked = false;
}

function cancel_import() {
    document.getElementById("import-state-container").classList.remove("visible");
    reset_import_dialog();
}

function import_value_description(value) {
    if (value === undefined) {
        return "missing";
    }
    return JSON.stringify(value);
}

function invalid_import_profile(profile, field, requirement) {
    const name = typeof profile.name === "string" ? profile.name : "<unnamed>";
    const id = profile.id === undefined ? "missing" : import_value_description(profile.id);
    throw new Error(
        "Profile \"" + name + "\" (ID " + id + "): `" + field + "` " + requirement +
        "; got " + import_value_description(profile[field]) + ".");
}

function validate_import_profile_choice(profile, field, choices) {
    if (!choices.includes(profile[field])) {
        invalid_import_profile(
            profile, field, "must be one of " + choices.map(
                (choice) => "`" + choice + "`").join(", "));
    }
}

function migrate_imported_profile(profile) {
    // Older backups predate these settings. A null target also appeared in
    // backups produced while an empty target field was accepted by the UI.
    if (profile.target_number === undefined || profile.target_number === null) {
        profile.target_number = _DEFAULT_TARGET_NUMBER;
    }
    if (profile.current_chord === undefined || profile.current_chord === null) {
        profile.current_chord = _DEFAULT_CHORD;
    }
    if (profile.current_instrument === undefined || profile.current_instrument === null) {
        profile.current_instrument = _DEFAULT_INSTRUMENT;
    }
    initialize_profile_defaults(profile);
}

function validate_import(imported) {
    if (imported === null || typeof imported !== "object" ||
        imported.state === null || typeof imported.state !== "object" ||
        imported.state.profiles === null || typeof imported.state.profiles !== "object" ||
        Array.isArray(imported.state.profiles)) {
        throw new Error("This file is not a CIM backup.");
    }

    for (const profile of Object.values(imported.state.profiles)) {
        if (profile === null || typeof profile !== "object" || Array.isArray(profile)) {
            throw new Error("The backup contains a profile that is not an object.");
        }
        if ((typeof profile.id !== "number" && typeof profile.id !== "string") ||
            !Number.isFinite(Number(profile.id))) {
            invalid_import_profile(profile, "id", "must be a numeric ID");
        }
        if (typeof profile.name !== "string" || profile.name.length === 0) {
            invalid_import_profile(profile, "name", "must be a non-empty string");
        }
        if (typeof profile.icon !== "string" || profile.icon.length === 0) {
            invalid_import_profile(profile, "icon", "must be a non-empty string");
        }

        migrate_imported_profile(profile);
        if (!Number.isInteger(Number(profile.target_number)) ||
            Number(profile.target_number) < 1) {
            invalid_import_profile(
                profile, "target_number", "must be a positive integer");
        }
        if (profile.stats === null || typeof profile.stats !== "object" ||
            Array.isArray(profile.stats)) {
            invalid_import_profile(profile, "stats", "must be an object");
        }
        validate_import_profile_choice(
            profile, "current_chord", Object.keys(CHORDS_TONE));
        validate_import_profile_choice(
            profile, "current_instrument", Object.keys(INSTRUMENT_INFO));
        validate_import_profile_choice(
            profile, "show_chord_mode", ["always", "black_only", "never"]);
        validate_import_profile_choice(
            profile, "reveal_chord_mode", ["always", "after_guess"]);
        validate_import_profile_choice(
            profile, "chord_display_mode",
            ["shapes_and_letters", "shapes_only", "letters_only"]);
        validate_import_profile_choice(
            profile, "single_note_mode",
            ["white_only_on_black", "all_on_black", "always", "never"]);
        validate_import_profile_choice(
            profile, "single_note_correctness_mode",
            ["only_correct", "only_incorrect", "always"]);
        if (typeof profile.persist_reaction_face !== "boolean") {
            invalid_import_profile(
                profile, "persist_reaction_face", "must be a boolean");
        }
    }

    if (imported.history === undefined || imported.history === null) {
        imported.history = {};
    }
    if (typeof imported.history !== "object" || Array.isArray(imported.history)) {
        throw new Error("The backup's session history is invalid.");
    }
    for (const [profile_id, profile_history] of Object.entries(imported.history)) {
        if (profile_history === null || typeof profile_history !== "object" ||
            Array.isArray(profile_history)) {
            throw new Error(
                "Session history for profile ID " + profile_id + " must be an object; got " +
                import_value_description(profile_history) + ".");
        }
        for (const [chord, sessions] of Object.entries(profile_history)) {
            if (!Array.isArray(sessions)) {
                throw new Error(
                    "Session history for profile ID " + profile_id + ", chord `" + chord +
                    "` must be an array; got " + import_value_description(sessions) + ".");
            }
        }
    }

    if (imported.state.changelog_last_read_date === undefined) {
        imported.state.changelog_last_read_date = null;
    }
    if (imported.state.suppress_changelog_notifications === undefined) {
        imported.state.suppress_changelog_notifications = false;
    }

    return imported;
}

function latest_backup_data_timestamp(imported) {
    let latest = 0;
    for (const profile of Object.values(imported.state.profiles)) {
        latest = Math.max(
            latest,
            Number(profile.settings_updated_time) || 0,
            Number(profile.stats?.updated_time) || 0);
    }
    for (const profile_history of Object.values(imported.history)) {
        for (const sessions of Object.values(profile_history)) {
            for (const session of sessions) {
                latest = Math.max(
                    latest,
                    Number(session.updated_time) || 0,
                    Number(session.start_time) || 0);
            }
        }
    }
    return latest;
}

async function import_state_file(file_input) {
    const file = file_input.files[0];
    if (file === undefined) {
        return;
    }

    try {
        _PENDING_IMPORT = validate_import(JSON.parse(await file.text()));
    } catch (error) {
        alert("Could not import this file: " + error.message);
        reset_import_dialog();
        return;
    }

    if (!Number.isFinite(Number(_PENDING_IMPORT.exported_at)) ||
        Number(_PENDING_IMPORT.exported_at) <= 0) {
        _PENDING_IMPORT.exported_at = latest_backup_data_timestamp(_PENDING_IMPORT);
    }

    document.getElementById("import-file-description").textContent =
        "Selected backup: " + file.name;
    try {
        prepare_import_preview();
    } catch (error) {
        alert("Could not import this file: " + error.message);
        reset_import_dialog();
        return;
    }
    document.getElementById("import-state-container").classList.add("visible");
}

function install_imported_data(state, history) {
    localStorage.setObject(STATE_KEY, state);
    localStorage.setObject(SESSION_HISTORY_KEY, history);
    window.location.reload();
}

function clone_object(value) {
    if (value === undefined) {
        return undefined;
    }
    return JSON.parse(JSON.stringify(value));
}

function profile_settings_differ(first, second) {
    return differing_settings(first, second, _PROFILE_SETTING_FIELDS).length > 0;
}

function differing_settings(first, second, fields) {
    return fields.filter(
        ([field]) => JSON.stringify(first[field]) !== JSON.stringify(second[field]));
}

function profile_settings_timestamp(profile, backup_timestamp=null) {
    if (Number.isFinite(profile.settings_updated_time)) {
        return profile.settings_updated_time;
    }
    if (Number.isFinite(backup_timestamp) && backup_timestamp > 0) {
        return backup_timestamp;
    }
    if (profile.stats !== undefined && Number.isFinite(profile.stats.updated_time)) {
        return profile.stats.updated_time;
    }
    return 0;
}

function current_backup_timestamp() {
    return Math.max(0, ...Object.values(STATE.profiles).map(
        (profile) => profile_settings_timestamp(profile)));
}

function next_profile_id(profiles) {
    let id = _GUEST_USER_ID + 1;
    while (Object.prototype.hasOwnProperty.call(profiles, id)) {
        id++;
    }
    return id;
}

function find_merge_profile_id(profiles, imported_profile) {
    const imported_id = String(imported_profile.id);
    const profile_at_id = profiles[imported_id];
    if (profile_at_id !== undefined &&
        (imported_profile.id == _GUEST_USER_ID ||
         profile_at_id.name.toLowerCase() === imported_profile.name.toLowerCase())) {
        return imported_id;
    }

    const matching_name = Object.values(profiles).find(
        (profile) => profile.name.toLowerCase() === imported_profile.name.toLowerCase());
    return matching_name === undefined ? null : String(matching_name.id);
}

function profile_sessions(profile_history) {
    const sessions = Object.values(profile_history || {}).flat()
        .filter((session) => Number(session.identifications) > 0)
        .map((session) => clone_object(session));

    const unique = new Map();
    for (const session of sessions) {
        const key = [session.start_time, session.updated_time,
                     session.identifications, session.current_chord].join("|");
        unique.set(key, session);
    }
    return Array.from(unique.values()).sort(
        (first, second) => (first.start_time || 0) - (second.start_time || 0));
}

function summarize_profile(profile, profile_history) {
    const sessions = profile_sessions(profile_history);
    const first = sessions.reduce((earliest, session) =>
        earliest === null || Number(session.start_time) < Number(earliest.start_time)
            ? session : earliest, null);
    const last = sessions.reduce((latest, session) =>
        latest === null || Number(session.updated_time) > Number(latest.updated_time)
            ? session : latest, null);
    return {
        sessions: sessions.length,
        first: first,
        last: last,
        last_updated: Number(profile.stats?.updated_time) || 0,
    };
}

function profile_has_importable_data(profile, profile_history) {
    if (summarize_profile(profile, profile_history).sessions > 0 ||
        Number(profile.stats?.identifications) > 0 ||
        profile.current_chord !== _DEFAULT_CHORD ||
        profile.current_instrument !== _DEFAULT_INSTRUMENT) {
        return true;
    }
    if (profile.id != _GUEST_USER_ID) {
        return true;
    }

    const defaults = {
        name: "Guest",
        icon: "fa-user",
        target_number: _DEFAULT_TARGET_NUMBER,
        show_chord_mode: _DEFAULT_SHOW_CHORD_MODE,
        reveal_chord_mode: _DEFAULT_REVEAL_CHORD_MODE,
        chord_display_mode: _DEFAULT_CHORD_DISPLAY_MODE,
        single_note_mode: _DEFAULT_SINGLE_NOTE_MODE,
        single_note_correctness_mode: _DEFAULT_SINGLE_NOTE_CORRECTNESS_MODE,
        persist_reaction_face: _DEFAULT_PERSIST_REACTION_FACE,
    };
    return profile_settings_differ(profile, defaults);
}

function format_import_date(timestamp) {
    return timestamp ? format_date(new Date(timestamp * 1000)) : "—";
}

function profile_conflict_count(local_profile, imported_profile) {
    if (local_profile === null) {
        return 0;
    }
    return differing_settings(
        local_profile, imported_profile, _PROFILE_SETTING_FIELDS).length;
}

function prepare_import_preview() {
    const imported_profiles = Object.values(_PENDING_IMPORT.state.profiles)
        .filter((profile) => profile_has_importable_data(
            profile, _PENDING_IMPORT.history[String(profile.id)]));
    _IMPORT_PROFILE_PLANS = imported_profiles.map((profile) => {
        const target_id = find_merge_profile_id(STATE.profiles, profile);
        const local_profile = target_id === null ? null : STATE.profiles[target_id];
        return {
            imported_id: String(profile.id),
            target_id: target_id,
            local: local_profile,
            imported: profile,
            action: null,
            conflicts: profile_conflict_count(local_profile, profile),
        };
    });

    if (_IMPORT_PROFILE_PLANS.length === 0) {
        throw new Error("This backup has no profiles with history or non-default settings.");
    }

    const profile_word = _IMPORT_PROFILE_PLANS.length === 1 ? "profile" : "profiles";
    const session_count = _IMPORT_PROFILE_PLANS.reduce((total, plan) =>
        total + summarize_profile(
            plan.imported, _PENDING_IMPORT.history[plan.imported_id]).sessions, 0);
    const global_conflict = differing_settings(
        STATE, _PENDING_IMPORT.state, _GLOBAL_SETTING_FIELDS).length > 0;
    const profile_conflicts = _IMPORT_PROFILE_PLANS.filter(
        (plan) => plan.conflicts > 0).length;
    const followups = profile_conflicts + (global_conflict ? 1 : 0);
    document.getElementById("import-followup-description").textContent =
        "The backup contains " + _IMPORT_PROFILE_PLANS.length + " " + profile_word +
        " and " + session_count + " completed " +
        (session_count === 1 ? "session" : "sessions") + ". " +
        (followups === 0
            ? "All merges can happen automatically."
            : "Depending on your selections, up to " + followups + " settings " +
              (followups === 1 ? "choice" : "choices") + " will follow.");
    document.getElementById("import-followup-description").textContent +=
        " Replace only replaces the selected profile; other profiles on this device are kept.";

    if (_IMPORT_PROFILE_PLANS.length === 1) {
        populate_single_profile_preview(_IMPORT_PROFILE_PLANS[0]);
    } else {
        populate_multiple_profile_preview();
    }
}

function append_profile_identity(container, profile) {
    const identity = document.createElement("div");
    identity.className = "import-profile-identity";
    const icon = document.createElement("i");
    icon.className = "fa fa-solid " + profile.icon;
    icon.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.textContent = profile.name;
    identity.append(icon, name);
    container.appendChild(identity);
}

function append_color_date(container, session, date_field) {
    const dot = document.createElement("div");
    dot.className = "import-color-dot " + session.current_chord;
    dot.title = session.current_chord;
    const date = document.createElement("span");
    date.textContent = format_import_date(session[date_field]);
    container.append(dot, date);
}

function render_profile_summary(container, profile, profile_history) {
    container.replaceChildren();
    if (profile === null) {
        const empty = document.createElement("p");
        empty.textContent = "No matching profile on this device.";
        empty.className = "import-merge-description";
        container.appendChild(empty);
        return;
    }

    append_profile_identity(container, profile);
    const summary = summarize_profile(profile, profile_history);
    const details = document.createElement("dl");
    details.className = "import-profile-detail";

    const append_detail = (label, value) => {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        if (typeof value === "string") {
            description.textContent = value;
        } else {
            description.appendChild(value);
        }
        details.append(term, description);
    };

    if (summary.sessions === 0) {
        append_detail("History", "No completed sessions");
    } else {
        const endpoints = document.createElement("span");
        endpoints.className = "import-history-endpoints";
        append_color_date(endpoints, summary.first, "start_time");
        const separator = document.createElement("span");
        separator.textContent = "–";
        endpoints.appendChild(separator);
        append_color_date(endpoints, summary.last, "updated_time");
        append_detail("History", endpoints);
    }
    append_detail("Sessions", String(summary.sessions));
    const current = document.createElement("span");
    current.className = "import-history-endpoints";
    append_color_date(current, {
        current_chord: profile.current_chord,
        updated_time: summary.last_updated,
    }, "updated_time");
    append_detail("Current", current);
    container.appendChild(details);
}

function populate_single_profile_preview(plan) {
    document.getElementById("import-single-profile").hidden = false;
    document.getElementById("import-multiple-profiles").hidden = true;
    render_profile_summary(
        document.getElementById("existing-profile-summary"),
        plan.local,
        plan.target_id === null ? {} : get_session_history()[plan.target_id]);
    render_profile_summary(
        document.getElementById("incoming-profile-summary"),
        plan.imported,
        _PENDING_IMPORT.history[plan.imported_id]);

    const description = plan.local === null
        ? "This is a new profile, so merging can happen automatically."
        : (plan.conflicts === 0
            ? "The profile settings agree, so merging can happen automatically."
            : "Merging will require one settings choice screen for this profile.");
    document.getElementById("single-profile-merge-description").textContent = description;
}

function append_table_cell(row, value) {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.appendChild(cell);
}

function append_table_summary(row, profile, profile_history) {
    if (profile === null) {
        const cell = document.createElement("td");
        cell.colSpan = 3;
        cell.textContent = "New profile";
        row.appendChild(cell);
        return;
    }
    const summary = summarize_profile(profile, profile_history);
    append_table_cell(row, format_import_date(summary.first?.start_time));
    append_table_cell(row, format_import_date(summary.last?.updated_time));
    append_table_cell(row, String(summary.sessions));
}

function populate_multiple_profile_preview() {
    document.getElementById("import-single-profile").hidden = true;
    document.getElementById("import-multiple-profiles").hidden = false;
    const body = document.getElementById("import-profile-table-body");
    body.replaceChildren();

    for (const [index, plan] of _IMPORT_PROFILE_PLANS.entries()) {
        const row = document.createElement("tr");
        const heading = document.createElement("th");
        heading.scope = "row";
        const identity = document.createElement("span");
        identity.className = "import-table-profile-name";
        const icon = document.createElement("i");
        icon.className = "fa fa-solid " + plan.imported.icon;
        const name = document.createElement("span");
        name.textContent = plan.imported.name;
        identity.append(icon, name);
        heading.appendChild(identity);
        const conflict_note = document.createElement("span");
        conflict_note.className = "import-table-conflicts";
        conflict_note.textContent = plan.conflicts === 0
            ? "Automatic merge"
            : plan.conflicts + " setting " +
              (plan.conflicts === 1 ? "difference" : "differences");
        heading.appendChild(conflict_note);
        row.appendChild(heading);

        append_table_summary(
            row,
            plan.local,
            plan.target_id === null ? {} : get_session_history()[plan.target_id]);
        append_table_summary(
            row, plan.imported, _PENDING_IMPORT.history[plan.imported_id]);

        for (const action of ["merge", "replace", "skip"]) {
            const cell = document.createElement("td");
            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = "import-profile-" + index;
            radio.value = action;
            const action_label = action === "skip" ? "Don't import" :
                action[0].toUpperCase() + action.slice(1);
            radio.setAttribute(
                "aria-label", action_label + " " + plan.imported.name);
            radio.addEventListener("change", () => {
                plan.action = action;
                update_import_continue_button();
            });
            cell.appendChild(radio);
            row.appendChild(cell);
        }
        body.appendChild(row);
    }
    update_import_continue_button();
}

function update_import_continue_button() {
    document.getElementById("continue-import-button").disabled =
        _IMPORT_PROFILE_PLANS.some((plan) => plan.action === null);
}

function clear_import_selections() {
    for (const radio of document.querySelectorAll(
            ".import-profile-table input[type='radio']")) {
        radio.checked = false;
    }
    for (const plan of _IMPORT_PROFILE_PLANS) {
        plan.action = null;
    }
    update_import_continue_button();
}

function select_all_import_profiles(action) {
    for (const [index, plan] of _IMPORT_PROFILE_PLANS.entries()) {
        plan.action = action;
        document.querySelector(
            "input[name='import-profile-" + index + "'][value='" + action + "']").checked = true;
    }
    update_import_continue_button();
}

function select_single_import_action(action) {
    _IMPORT_PROFILE_PLANS[0].action = action;
    continue_import_selection();
}

function continue_import_selection() {
    apply_import_plan();
}

function merge_session_arrays(current_sessions, imported_sessions) {
    const sessions = [...(current_sessions || []), ...(imported_sessions || [])];
    const unique_sessions = new Map();
    for (const session of sessions) {
        const key = [session.start_time, session.updated_time,
                     session.identifications, session.current_chord].join("|");
        unique_sessions.set(key, clone_object(session));
    }
    return Array.from(unique_sessions.values()).sort(
        (first, second) => (first.start_time || 0) - (second.start_time || 0));
}

function merge_profile_history(target_history, imported_history) {
    for (const [chord, sessions] of Object.entries(imported_history || {})) {
        target_history[chord] = merge_session_arrays(target_history[chord], sessions);
    }
}

function newer_profile(first, second) {
    const first_time = first.stats?.updated_time || 0;
    const second_time = second.stats?.updated_time || 0;
    return first_time >= second_time ? first : second;
}

function latest_changelog_read_date(local_date, imported_date) {
    if (local_date === null || local_date === undefined) {
        return imported_date ?? null;
    }
    if (imported_date === null || imported_date === undefined) {
        return local_date;
    }
    return local_date >= imported_date ? local_date : imported_date;
}

function apply_import_plan() {
    const imported_state = _PENDING_IMPORT.state;
    const imported_timestamp = Number(_PENDING_IMPORT.exported_at) || 0;
    const local_timestamp = current_backup_timestamp();

    _IMPORT_MERGED_STATE = clone_object(STATE);
    _IMPORT_MERGED_HISTORY = clone_object(get_session_history());
    _IMPORT_CONFLICTS = [];

    const selected_plans = _IMPORT_PROFILE_PLANS.filter(
        (plan) => plan.action !== "skip");
    if (selected_plans.length === 0) {
        cancel_import();
        return;
    }
    for (const plan of selected_plans) {
        const imported_profile = plan.imported;
        let target_id = plan.target_id;
        if (target_id === null) {
            target_id = String(imported_profile.id);
            if (Object.prototype.hasOwnProperty.call(
                    _IMPORT_MERGED_STATE.profiles, target_id)) {
                target_id = String(next_profile_id(_IMPORT_MERGED_STATE.profiles));
            }
            const added_profile = clone_object(imported_profile);
            added_profile.id = Number(target_id);
            _IMPORT_MERGED_STATE.profiles[target_id] = added_profile;
        } else if (plan.action === "replace") {
            const replacement = clone_object(imported_profile);
            replacement.id = _IMPORT_MERGED_STATE.profiles[target_id].id;
            _IMPORT_MERGED_STATE.profiles[target_id] = replacement;
        } else {
            const local_profile = _IMPORT_MERGED_STATE.profiles[target_id];
            const base_profile = clone_object(newer_profile(local_profile, imported_profile));
            base_profile.id = local_profile.id;
            _IMPORT_MERGED_STATE.profiles[target_id] = base_profile;

            const differing_fields = differing_settings(
                local_profile, imported_profile, _PROFILE_SETTING_FIELDS);
            if (differing_fields.length > 0) {
                const local_settings_time =
                    profile_settings_timestamp(local_profile);
                const imported_settings_time =
                    profile_settings_timestamp(imported_profile, imported_timestamp);
                _IMPORT_CONFLICTS.push({
                    target_id: target_id,
                    local: clone_object(local_profile),
                    imported: clone_object(imported_profile),
                    fields: differing_fields,
                    kind: "profile",
                    name: local_profile.name,
                    newer: imported_settings_time > local_settings_time
                        ? "imported" : "local",
                });
            }
        }

        const imported_profile_history =
            _PENDING_IMPORT.history[plan.imported_id] || {};
        if (plan.action === "replace") {
            _IMPORT_MERGED_HISTORY[target_id] = clone_object(imported_profile_history);
        } else {
            if (_IMPORT_MERGED_HISTORY[target_id] === undefined) {
                _IMPORT_MERGED_HISTORY[target_id] = {};
            }
            merge_profile_history(
                _IMPORT_MERGED_HISTORY[target_id], imported_profile_history);
        }
    }

    // Reading the changelog in either backup means it remains read. An import
    // must never make a previously dismissed notification unread again.
    _IMPORT_MERGED_STATE.changelog_last_read_date = latest_changelog_read_date(
        _IMPORT_MERGED_STATE.changelog_last_read_date,
        imported_state.changelog_last_read_date);

    const global_fields = differing_settings(
        STATE, imported_state, _GLOBAL_SETTING_FIELDS);
    if (selected_plans.length > 0 && global_fields.length > 0) {
        _IMPORT_CONFLICTS.push({
            target_id: null,
            local: clone_object(STATE),
            imported: clone_object(imported_state),
            fields: global_fields,
            kind: "global",
            name: "Global settings",
            newer: imported_timestamp > local_timestamp ? "imported" : "local",
        });
    }

    if (_IMPORT_CONFLICTS.length === 0) {
        install_imported_data(_IMPORT_MERGED_STATE, _IMPORT_MERGED_HISTORY);
        return;
    }

    _IMPORT_CONFLICT_INDEX = 0;
    document.getElementById("import-action-step").hidden = true;
    document.getElementById("import-conflict-step").hidden = false;
    populate_import_settings_conflict();
}

function setting_display_value(field, value) {
    if (typeof value === "boolean") {
        return value ? "Yes" : "No";
    }
    return String(value).replaceAll("_", " ");
}

function populate_import_settings_conflict() {
    const conflict = _IMPORT_CONFLICTS[_IMPORT_CONFLICT_INDEX];
    const grid = document.getElementById("import-settings-grid");
    grid.replaceChildren();
    document.getElementById("import-conflict-title").textContent =
        "Merge conflicts found for " + conflict.name + " (" +
        (_IMPORT_CONFLICT_INDEX + 1) + " of " + _IMPORT_CONFLICTS.length + " conflicts)";
    document.getElementById("import-conflict-description").textContent =
        conflict.kind === "global"
            ? "Choose which value to keep for the app-wide setting."
            : "Choose which value to keep for each setting that differs.";

    const local_age = conflict.newer === "local" ? "newer" : "older";
    const imported_age = conflict.newer === "imported" ? "newer" : "older";
    for (const heading of [
            "Setting",
            "On this device (" + local_age + ")",
            "From backup (" + imported_age + ")"]) {
        const element = document.createElement("div");
        element.className = "import-setting-heading";
        element.textContent = heading;
        grid.appendChild(element);
    }

    const selected_side = conflict.kind === "global" || _IMPORT_CHOICE_FOR_ALL === null
        ? conflict.newer
        : (_IMPORT_CHOICE_FOR_ALL === "newer"
            ? conflict.newer
            : (conflict.newer === "local" ? "imported" : "local"));

    for (const [field, label] of conflict.fields) {
        const label_element = document.createElement("div");
        label_element.className = "import-setting-name";
        label_element.textContent = label;
        grid.appendChild(label_element);

        for (const side of ["local", "imported"]) {
            const value_label = document.createElement("label");
            value_label.className = "import-setting-value";
            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = "import-setting-" + field;
            radio.value = side;
            radio.checked = side === selected_side;
            value_label.appendChild(radio);
            const value_element = document.createElement("span");
            value_element.className = "import-setting-value-text";
            if (field === "icon") {
                const icon = document.createElement("i");
                icon.className = "fa fa-solid import-setting-icon " + conflict[side][field];
                icon.setAttribute("aria-label", setting_display_value(
                    field, conflict[side][field]));
                value_element.appendChild(icon);
            } else {
                value_element.textContent = setting_display_value(
                    field, conflict[side][field]);
            }
            value_label.appendChild(value_element);
            grid.appendChild(value_label);
        }
    }

    const remaining_users = _IMPORT_CONFLICTS.slice(_IMPORT_CONFLICT_INDEX + 1)
        .filter((remaining) => remaining.kind === "profile").length;
    const apply_container = document.getElementById("apply-import-choice-to-all").closest("label");
    apply_container.hidden = conflict.kind !== "profile" || remaining_users === 0;
    document.getElementById("apply-import-choice-label").textContent =
        "Apply choice to remaining " + remaining_users + " " +
        (remaining_users === 1 ? "user" : "users");

    const next_button = document.getElementById("next-import-conflict-button");
    next_button.textContent = _IMPORT_CONFLICT_INDEX === _IMPORT_CONFLICTS.length - 1
        ? "Finish import" : "Next conflict";
}

function choose_all_import_settings(age) {
    const conflict = _IMPORT_CONFLICTS[_IMPORT_CONFLICT_INDEX];
    const side = age === "newer"
        ? conflict.newer
        : (conflict.newer === "local" ? "imported" : "local");
    for (const radio of document.querySelectorAll(
            "#import-settings-grid input[type='radio'][value='" + side + "']")) {
        radio.checked = true;
    }

    if (conflict.kind === "profile" &&
        document.getElementById("apply-import-choice-to-all").checked) {
        _IMPORT_CHOICE_FOR_ALL = age;
    }
}

function save_import_settings_choice() {
    const conflict = _IMPORT_CONFLICTS[_IMPORT_CONFLICT_INDEX];
    const merge_target = conflict.kind === "global"
        ? _IMPORT_MERGED_STATE
        : _IMPORT_MERGED_STATE.profiles[conflict.target_id];
    for (const [field] of conflict.fields) {
        const selected = document.querySelector(
            "input[name='import-setting-" + field + "']:checked").value;
        merge_target[field] = clone_object(conflict[selected][field]);
    }
    if (conflict.kind === "profile") {
        merge_target.settings_updated_time = Math.max(
            profile_settings_timestamp(conflict.local),
            profile_settings_timestamp(
                conflict.imported, Number(_PENDING_IMPORT.exported_at) || 0));
    }

    _IMPORT_CONFLICT_INDEX++;
    if (_IMPORT_CONFLICT_INDEX === _IMPORT_CONFLICTS.length) {
        install_imported_data(_IMPORT_MERGED_STATE, _IMPORT_MERGED_HISTORY);
        return;
    }
    document.getElementById("apply-import-choice-to-all").checked = false;
    populate_import_settings_conflict();
}

const WEEK_SECONDS = 7 * 24 * 3600;

function get_current_coefficients() {
    if (_CURRENT_COEFFICIENTS !== null) {
        return _CURRENT_COEFFICIENTS;
    }
    let current_time = get_current_timestamp();
    const unfiltered_session_history = get_current_session_history();

    // Look at the most recent 1 week of identifications for the specified
    // color, where "most recent" is defined as the week leading up to the
    // most recent session taken to completion.
    if (unfiltered_session_history.length > 1) {
        current_time = Math.max(...unfiltered_session_history.map(
        (x) => is_completed_session(x) ? x.start_time : 0));
    }

    const recent_confusion_matrices = unfiltered_session_history
        .filter((x) => (current_time - x.start_time) < WEEK_SECONDS)
        .map((x) => x.confusion_matrix);
    const num_chords = Object.keys(CHORDS_TONE).indexOf(STATE.current_chord) + 1;

    const matrix = merge_matrices(recent_confusion_matrices, num_chords);

    return calculate_coefficients(matrix);
}

function merge_matrices(confusion_matrices, num_chords) {
    // Initialize to all zeroes
    let chords = Object.keys(CHORDS_TONE).slice(0, num_chords);
    let out_matrix = Object.fromEntries(chords.map((x) => [x, Object.fromEntries(chords.map((x) => [x, 0]))]));
    for (const cm of confusion_matrices) {
        for (const ok of Object.keys(cm)) {
            for (const ik of Object.keys(cm[ok])) {
                out_matrix[ok][ik] = out_matrix[ok][ik] + cm[ok][ik];
            }
        }
    }

    return out_matrix;
}

function normalize_array_masked(arr, mask) {
    const norm_to = 1 - sum(arr.filter((_, i) => mask[i]));
    const norm_factor = sum(arr.filter((_, i) => !mask[i])) / norm_to;
    return arr.map((val, i) => (mask[i]) ? val : val / norm_factor);
}

function calculate_coefficients(matrix, wrong_weight = 5.0, mistaken_for_weight = 1.5, threshold = 5) {
    // For adaptive learning mode, we want to adjust the frequency inversely with
    // both the frequency that the user got the chord wrong *and* the frequency
    // that the user mistakenly chose the color in question. So if the user
    // consistently mistakes blue for red (but never mistakes red for blue),
    // we want to show blue more frequently *and* red more frequently, but with
    // different coefficients.
    //
    // The non-normalized coefficient for chord i (c_i) is calculated from the
    // matrix M with weights w_w (weight given to each wrong answer when the
    // correct answer is chord i) and w_m (weight given to each wrong answer
    // when chord i was chosen) as follows:
    //
    // c_i = f_i * (M_{i,i} + w_w*(Σ_{k≠i}M_{i,k}) + w_m*(Σ_{k≠i}M_{k,i})
    //
    // Where the factor f_i is given by:
    //
    // f_i = Σ_{k} M_{i,k}.
    //
    // If f_i is less than the threshold value, the final, normalized
    // coefficient is set to 1/len(c), and all other coefficients are
    // re-normalized accordingly. The minimum value of all coefficients is
    // set to 1/(10 + len(c), except the most recent chord, which has a
    // minimum coefficient of 1 / len(c); if the natural coefficient for
    // a given chord falls below the minimum coefficient, it is set to the
    // minimum value, and all other coefficients are adjusted accordingly
    // (except for those with no entries, which will always be fixed at
    // (1/len(c)).
    const chords = Object.keys(matrix);
    const num_chords = chords.length;
    const default_value = 1 / num_chords;
    let coefficients = new Array(num_chords).fill(0);
    let num_chances = new Array(num_chords).fill(0);
    let min_values = new Array(num_chords).fill(1 / (10 + num_chords));
    min_values[num_chords - 1] = 1 / num_chords;

    // Populate with un-normalized values
    for (const [correct_index, correct_chord] of chords.entries()) {
        for (const [chosen_index, chosen_chord] of chords.entries()) {
            const value = matrix[correct_chord][chosen_chord];
            if (value === undefined) {
                continue;
            }
            if (chosen_index != correct_index) {
                coefficients[correct_index] += value * wrong_weight;
                coefficients[chosen_index] += value * mistaken_for_weight;
            } else {
                coefficients[correct_index] += value;
            }
            num_chances[correct_index] += value;
        }
    }

    // First establish the mask and fix the masked values
    let mask = num_chances.map((x) => x < threshold);
    coefficients = coefficients.map((value, i) => mask[i] ? default_value : value);

    // Iteratively normalize
    let normalized = false;
    while (!normalized) {
        coefficients = normalize_array_masked(coefficients, mask);
        normalized = true;
        for (const [index, value] of coefficients.entries()) {
            const min_coefficient = min_values[index];
            if (value < min_coefficient) {
                mask[index] = true;
                coefficients[index] = min_coefficient;
                normalized = false;
                break;
            }
        }
    }

    return coefficients;
}

function clean_session_history() {
    console.log("Cleaning session history");
    let full_history = get_session_history();
    // Remove any sessions that have 0 identifications, and for any
    // remaining sessions, make sure that the chord recorded is the right one
    // (this only applies to sessions recorded before a certain bug was fixed).
    for (let profile_history of Object.values(full_history)) {
        // There is a bug that can occur when you use the "red" easter egg where
        // the session is saved with an empty chord. We will just remove these,
        // as they are not important.
        if (profile_history[""] !== undefined) {
            delete profile_history[""];
        }

        for (const chord of Object.keys(profile_history)) {
            profile_history[chord] = profile_history[chord].filter(
                    (o) => o.identifications || (!o.done && is_recent(o.updated_time)))
                .map(function(o) {
                    if (o.current_chord != chord) {
                        o.current_chord = chord;
                    }

                    return o;
                })
                .reduce((accumulator, value) => {
                    // Remove duplicates
                    const last_session = accumulator[accumulator.length - 1];
                    if (last_session === undefined || value.identifications !== last_session.identifications ||
                        value.start_time !== last_session.start_time) {
                        accumulator.push(value);
                    }

                    return accumulator;

                }, []);
        }
    }

    save_session_history();
}

document.addEventListener("DOMContentLoaded", function() {
    load_state();

    const profile = get_current_profile();

    let stats = profile.stats;
    if (stats !== undefined && stats.updated_time !== undefined) {
        if (!is_recent(stats.updated_time)) {
            reset_stats();
        }
    }

    populate_profile_ui_elements();
    set_chord_display_mode(profile.chord_display_mode);
    change_instrument(profile.current_instrument);
    change_selector(profile.current_chord);
    populate_infobox_triggers();
    populate_profile_pulldown();
    update_stats_display();
    clean_session_history();
    check_changelog_badge();

    document.getElementById(_CHANGELOG_SCROLL_CONTENT_ID).addEventListener(
        "scroll", update_changelog_visibility, { passive: true });
    window.addEventListener("resize", update_changelog_visibility);
});

document.addEventListener("click", function(event) {
    if (_CURRENT_INFOBOX === null || _CURRENT_INFOBOX.contains(event.target)) {
        return;
    }

    for (const infobox_trigger of _INFOBOX_TRIGGERS) {
        if (infobox_trigger.contains(event.target)) {
            return;
        }
    }

    toggle_visibility(_CURRENT_INFOBOX);
});

// Support storing and retrieving objects from localStorage
Storage.prototype.setObject = function(key, value) {
    this.setItem(key, JSON.stringify(value));
}

Storage.prototype.getObject = function(key) {
    var value = this.getItem(key);
    return value && JSON.parse(value);
}
