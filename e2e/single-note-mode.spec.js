import fs from "node:fs";

import { test, expect, goto_app, play_and_wait, audio_starts } from "./fixtures/audio.js";
import { add_profile, answer_rounds } from "./fixtures/flows.js";

// The single note mode is the standalone exercise selected with the mode
// pulldown, where the notes take the place of the flags. The quiz that
// follows a chord (single-note.spec.js) shares its note targets.
const MODE_SELECTOR = "#trainer-mode-selector";
const TARGETS = "#single-note-selector-container .note-target";
const NOTE_HISTORY_KEY = "cim_note_session_history";

async function wait_for_app(page) {
    await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
}

function note_target(page, note) {
    return page.locator(`${TARGETS}[data-note="${note}"]`);
}

function visible_notes(page) {
    return page.locator(`${TARGETS}.visible`).evaluateAll(
        (targets) => targets.map((target) => target.dataset.note));
}

// Plays the next note (with the play button for the first round of a
// session, otherwise with the next button) and answers it. Returns the note
// that was played.
async function answer_note(page, { first, correct }) {
    if (first) {
        await play_and_wait(page);
    } else {
        await page.locator("#next-chord").click();
        await page.waitForFunction("_AUDIO_PLAYED === true", null, { timeout: 15000 });
    }

    const played = await page.evaluate("_CORRECT_NOTE");
    const chosen = correct ? played : await page.evaluate(
        () => get_selected_notes().find((note) => note !== _CORRECT_NOTE));
    await note_target(page, chosen).click();
    return { played, chosen };
}

function stored(page, key) {
    return page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key);
}

function sessions_with_answers(history, profile_id) {
    return Object.values(history?.[profile_id] ?? {}).flat()
        .filter((session) => session.identifications > 0);
}

async function unlock_import_export(page) {
    await page.locator("img.logo").click({ clickCount: 6 });
    await expect(page.locator("#upload-link")).toHaveClass(/visible/);
}

async function upload_backup(page, backup) {
    await page.locator("#import-file-input").setInputFiles({
        name: "backup.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(backup)),
    });
}

function chord_session(start_time, current_chord = "yellow") {
    return {
        current_chord,
        start_time,
        updated_time: start_time + 60,
        correct: 2,
        identifications: 3,
        confusion_matrix: { red: { red: 2, yellow: 1 } },
        notes: { correct: 0, identifications: 0, confusion_matrix: {} },
        done: true,
    };
}

function note_session(start_time, current_chord = "red") {
    return {
        current_chord,
        trainer_mode: "single_notes",
        start_time,
        updated_time: start_time + 60,
        correct: 1,
        identifications: 2,
        confusion_matrix: { C4: { C4: 1, E4: 1 } },
        notes: { correct: 0, identifications: 0, confusion_matrix: {} },
        done: true,
    };
}

test.describe("Single note mode", () => {
    test("the mode pulldown switches exercises and the choice persists", async ({ page }) => {
        await goto_app(page);

        // The chord trainer is the default, with the notes tucked away in
        // the (closed) quiz that follows a chord.
        await expect(page.locator(MODE_SELECTOR)).toHaveValue("chords");
        await expect(page.locator("#flag-holder")).toBeVisible();
        await expect(page.locator("#single-note-selector-container")).toBeHidden();

        // The single note mode starts with the three notes of the first chord.
        await page.locator(MODE_SELECTOR).selectOption("single_notes");
        await expect(page.locator("#flag-holder")).toBeHidden();
        await expect(page.locator("#chord-selector")).toHaveValue("red");
        expect(await visible_notes(page)).toEqual(["C4", "E4", "G4"]);
        for (const note of ["C4", "E4", "G4"]) {
            await expect(note_target(page, note)).toBeVisible();
        }

        // Each level adds the notes of its chord.
        await page.locator("#chord-selector").selectOption("blue");
        expect(await visible_notes(page)).toEqual(["B3", "C4", "D4", "E4", "F4", "G4", "A4"]);

        await page.reload();
        await wait_for_app(page);
        await expect(page.locator(MODE_SELECTOR)).toHaveValue("single_notes");
        await expect(page.locator("#chord-selector")).toHaveValue("blue");
        await expect(page.locator(`${TARGETS}.visible`)).toHaveCount(7);
        await expect(page.locator("#flag-holder")).toBeHidden();

        // The chord trainer kept its own level in the meantime.
        await page.locator(MODE_SELECTOR).selectOption("chords");
        await expect(page.locator("#chord-selector")).toHaveValue("yellow");
        await expect(page.locator("#flag-holder .flag-wrapper.visible")).toHaveCount(2);
        await expect(page.locator("#single-note-selector-container")).toBeHidden();

        await page.reload();
        await wait_for_app(page);
        await expect(page.locator(MODE_SELECTOR)).toHaveValue("chords");
        await expect(page.locator("#flag-holder .flag-wrapper.visible")).toHaveCount(2);

        await page.locator(MODE_SELECTOR).selectOption("single_notes");
        await expect(page.locator("#chord-selector")).toHaveValue("blue");
    });

    test("the mode is remembered per profile", async ({ page }) => {
        await goto_app(page);
        await page.locator(MODE_SELECTOR).selectOption("single_notes");

        // New profiles start with the chord trainer.
        await add_profile(page, { name: "Chordy" });
        await expect(page.locator(MODE_SELECTOR)).toHaveValue("chords");
        await expect(page.locator("#flag-holder")).toBeVisible();

        await page.locator("#profile-infobox-trigger").click();
        await page.locator("#profile-container .pulldown-profile", { hasText: "Guest" }).click();
        await expect(page.locator("#profile-text")).toHaveText("Guest");
        await expect(page.locator(MODE_SELECTOR)).toHaveValue("single_notes");
        await expect(page.locator(`${TARGETS}.visible`)).toHaveCount(3);
        await expect(page.locator("#flag-holder")).toBeHidden();
    });

    test("a full session of right and wrong answers ends up in the note history",
         async ({ page }) => {
        await goto_app(page);
        await add_profile(page, { name: "Notey", target_number: 4 });
        const profile_id = await page.evaluate("STATE.current_profile");
        await page.locator(MODE_SELECTOR).selectOption("single_notes");
        await page.locator("#chord-selector").selectOption("yellow");

        // Answers are not accepted before the note has been played.
        await page.locator(`${TARGETS}.visible`).first().click();
        await expect(page.locator("#stats-total")).toHaveText("0");

        // A correct answer; the note actually sounds.
        const starts_before = await audio_starts(page);
        const first = await answer_note(page, { first: true, correct: true });
        expect(await audio_starts(page)).toBeGreaterThan(starts_before);
        await expect(note_target(page, first.played)).toHaveClass(/note-correct/);
        await expect(page.locator("#stats-correct")).toHaveText("1");
        await expect(page.locator("#stats-total")).toHaveText("1");

        // A second answer to the same note is ignored.
        await page.locator(`${TARGETS}.visible:not(.note-correct)`).first().click();
        await expect(page.locator("#stats-total")).toHaveText("1");

        // A wrong answer is marked and the right note revealed. Moving on
        // clears the marks of the previous round.
        const second = await answer_note(page, { first: false, correct: false });
        await expect(note_target(page, first.played)).not.toHaveClass(/note-correct/);
        await expect(note_target(page, second.chosen)).toHaveClass(/note-incorrect/);
        await expect(note_target(page, second.played)).toHaveClass(/note-correct/);
        await expect(page.locator("#stats-correct")).toHaveText("1");
        await expect(page.locator("#stats-total")).toHaveText("2");
        await expect(page.locator("#stats-percent")).toHaveText("(50.0%)");

        const third = await answer_note(page, { first: false, correct: true });
        await expect(page.locator("#stats-container")).not.toHaveClass(/done/);
        const fourth = await answer_note(page, { first: false, correct: true });
        await expect(page.locator("#stats-container")).toHaveClass(/done/);
        await expect(page.locator("#stats-total")).toHaveText("4");

        // The same note never comes twice in a row. Four rounds would not
        // show that reliably, so draw a few hundred more notes directly.
        const played = [first, second, third, fourth].map((round) => round.played);
        played.push(...await page.evaluate(() => {
            const drawn = [];
            for (let i = 0; i < 300; i++) {
                select_new_note();
                drawn.push(_CORRECT_NOTE);
            }
            return drawn;
        }));
        for (let i = 1; i < played.length; i++) {
            expect(played[i]).not.toBe(played[i - 1]);
        }
        expect(new Set(played).size).toBe(5);

        await page.locator("#reset-button").click();
        await expect(page.locator("#stats-total")).toHaveText("0");

        const note_sessions = sessions_with_answers(
            await stored(page, NOTE_HISTORY_KEY), profile_id);
        expect(note_sessions).toHaveLength(1);
        expect(note_sessions[0]).toMatchObject({
            trainer_mode: "single_notes",
            current_chord: "yellow",
            correct: 3,
            identifications: 4,
            done: true,
        });
        expect(note_sessions[0].confusion_matrix[second.played][second.chosen]).toBe(1);
        const tallied = Object.values(note_sessions[0].confusion_matrix)
            .flatMap((row) => Object.values(row)).reduce((a, b) => a + b, 0);
        expect(tallied).toBe(4);

        // Nothing was recorded as a chord session.
        expect(sessions_with_answers(
            await stored(page, "cim_session_history"), profile_id)).toEqual([]);

        // The session is listed in the statistics, marked as a note session.
        await page.locator("#stats-history-trigger").click();
        const rows = page.locator("#stats-history-container .stats-history-item");
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toHaveClass(/single-note-session/);
        await expect(rows.first().locator(".session-stats")).toHaveText("♪ 3 / 4 (75.0%)");
        await expect(rows.first().locator(".stats-color")).toHaveClass(/yellow/);
    });

    test("chord sessions and the chord weighting are unaffected by note sessions",
         async ({ page }) => {
        await goto_app(page);
        await page.locator("#chord-selector").selectOption("blue");

        // The session from weighting.spec.js: blue is often mistaken for red.
        await page.evaluate(() => {
            const now = Date.now() / 1000;
            const session = {
                current_chord: "blue",
                start_time: now - 600,
                updated_time: now - 600,
                correct: 25,
                identifications: 35,
                done: true,
                confusion_matrix: {
                    red: { red: 10 },
                    yellow: { yellow: 10 },
                    blue: { blue: 5, red: 10 },
                },
                notes: { correct: 0, identifications: 0, confusion_matrix: {} },
            };
            localStorage.setItem(
                "cim_session_history", JSON.stringify({ 100: { blue: [session] } }));
        });
        await page.reload();
        await wait_for_app(page);
        const coefficients_before = await page.evaluate("get_current_coefficients()");
        const chord_sessions_before = sessions_with_answers(
            await stored(page, "cim_session_history"), 100);
        expect(chord_sessions_before).toHaveLength(1);

        // An unfinished chord session, set aside by switching modes...
        await answer_rounds(page, 2, true);
        await expect(page.locator("#stats-total")).toHaveText("2");
        await page.locator(MODE_SELECTOR).selectOption("single_notes");
        await expect(page.locator("#stats-total")).toHaveText("0");

        // ... a finished note session at the same level, all wrong ...
        await page.locator("#chord-selector").selectOption("blue");
        await answer_note(page, { first: true, correct: false });
        await answer_note(page, { first: false, correct: false });
        await page.locator("#reset-button").click();
        // ... and an unfinished one.
        await answer_note(page, { first: true, correct: true });
        await expect(page.locator("#stats-total")).toHaveText("1");

        // Back in the chord trainer the chord session is resumed.
        await page.locator(MODE_SELECTOR).selectOption("chords");
        await expect(page.locator("#chord-selector")).toHaveValue("blue");
        await expect(page.locator("#stats-correct")).toHaveText("2");
        await expect(page.locator("#stats-total")).toHaveText("2");
        await expect(page.locator("#sn-stats-display")).not.toHaveClass(/visible/);

        // The chord history holds only chord sessions: the seeded one and
        // the one in progress.
        const chord_sessions = sessions_with_answers(
            await stored(page, "cim_session_history"), 100);
        expect(chord_sessions.filter((session) => session.trainer_mode !== undefined))
            .toEqual([]);
        expect(chord_sessions.filter((session) => session.done))
            .toEqual(chord_sessions_before);
        for (const session of chord_sessions) {
            for (const key of Object.keys(session.confusion_matrix)) {
                expect(["red", "yellow", "blue"]).toContain(key);
            }
        }

        // Finishing the chord session, the weights only reflect the two
        // chord answers given since: the note answers changed nothing.
        const expected = await page.evaluate(() => {
            const matrices = get_session_history()[100].blue
                .map((session) => session.confusion_matrix);
            return calculate_coefficients(merge_matrices(matrices, 3));
        });
        await page.evaluate("_CURRENT_COEFFICIENTS = null");
        const coefficients_after = await page.evaluate("get_current_coefficients()");
        expect(coefficients_after).toEqual(expected);
        expect(coefficients_after).toHaveLength(coefficients_before.length);

        // The unfinished note session is resumed as well.
        await page.locator(MODE_SELECTOR).selectOption("single_notes");
        await expect(page.locator("#stats-total")).toHaveText("1");
        const note_sessions = sessions_with_answers(await stored(page, NOTE_HISTORY_KEY), 100);
        expect(note_sessions.map((session) => session.identifications).sort())
            .toEqual([1, 2]);
    });

    test("the quiz that follows a chord still works after visiting the note mode",
         async ({ page }) => {
        await goto_app(page);
        await add_profile(page, {
            name: "Notey",
            icon: "npis-bolt",
            single_note_mode: "always",
            single_note_correctness_mode: "always",
        });
        await page.locator(MODE_SELECTOR).selectOption("single_notes");
        await page.locator("#chord-selector").selectOption("brown");
        await answer_note(page, { first: true, correct: false });
        await page.locator(MODE_SELECTOR).selectOption("chords");

        await play_and_wait(page);
        const correct_color = await page.evaluate("_CORRECT_COLOR");
        await page.locator(`#${correct_color}-flag .flag`).click();
        await expect(page.locator("#single-note-trainer")).toHaveClass(/visible/);
        await expect(page.locator(`#single-note-trainer ${TARGETS}.visible`)).toHaveCount(3);
        await expect(page.locator(`${TARGETS}.note-correct, ${TARGETS}.note-incorrect`))
            .toHaveCount(0);
        await page.waitForFunction("_NOTE_AUDIO_PLAYED === true", null, { timeout: 15000 });

        const correct_note = await page.evaluate("_CORRECT_NOTE");
        await note_target(page, correct_note).click();
        await expect(note_target(page, correct_note)).toHaveClass(/note-correct/);
        await expect(page.locator("#stats-total")).toHaveText("1");
        await expect(page.locator("#note-stats-correct")).toHaveText("1");
        await expect(page.locator("#note-stats-total")).toHaveText("1");

        // Switching modes with the quiz open closes it instead of leaving
        // it behind without its notes.
        await page.locator(MODE_SELECTOR).selectOption("single_notes");
        await expect(page.locator("#single-note-trainer")).not.toHaveClass(/visible/);
        await expect(page.locator(`${TARGETS}.visible`)).toHaveCount(12);
        await expect(page.locator(`${TARGETS}.note-correct`)).toHaveCount(0);
    });

    for (const capacitor of [false, true]) {
        test(`all the notes fit on a phone screen${capacitor ? " in the Android app" : ""}`,
             async ({ page }) => {
            await page.setViewportSize({ width: 390, height: 844 });
            if (capacitor) {
                await page.addInitScript(() => { window.Capacitor = {}; });
            }
            await goto_app(page);
            await page.locator(MODE_SELECTOR).selectOption("single_notes");
            await page.locator("#chord-selector").selectOption("skyblue");
            await expect(page.locator(`${TARGETS}.visible`)).toHaveCount(18);

            const stats_box = await page.locator("#stats-container").boundingBox();
            const controls_box = await page.locator("#play-button").boundingBox();
            for (const target of await page.locator(`${TARGETS}.visible`).all()) {
                const box = await target.boundingBox();
                expect(box.x).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width).toBeLessThanOrEqual(390);
                expect(box.y).toBeGreaterThanOrEqual(controls_box.y + controls_box.height - 1);
                expect(box.y + box.height).toBeLessThanOrEqual(stats_box.y + 1);
                expect(box.height).toBeGreaterThan(40);
            }
            for (const selector of [MODE_SELECTOR, "#chord-selector", "#instrument-selector"]) {
                const box = await page.locator(selector).boundingBox();
                expect(box.x).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width).toBeLessThanOrEqual(390);
            }
        });
    }
});

test.describe("Single note mode data", () => {
    test("state saved before the mode existed loads unchanged into the chord trainer",
         async ({ page }) => {
        await goto_app(page);
        const now = Math.floor(Date.now() / 1000);
        const old_history = {
            100: { yellow: [chord_session(now - 5000)], blue: [chord_session(now - 9000, "blue")] },
        };
        await page.evaluate(({ old_history }) => {
            const state = JSON.parse(localStorage.getItem("cim_state"));
            delete state.current_note_level;
            for (const profile of Object.values(state.profiles)) {
                delete profile.trainer_mode;
                delete profile.current_note_level;
                delete profile.note_trainer_stats;
            }
            localStorage.setItem("cim_state", JSON.stringify(state));
            localStorage.setItem("cim_session_history", JSON.stringify(old_history));
            localStorage.removeItem("cim_note_session_history");
        }, { old_history });
        await page.reload();
        await wait_for_app(page);

        await expect(page.locator(MODE_SELECTOR)).toHaveValue("chords");
        await expect(page.locator("#flag-holder .flag-wrapper.visible")).toHaveCount(2);
        expect(sessions_with_answers(await stored(page, "cim_session_history"), 100)
            .sort((a, b) => a.start_time - b.start_time))
            .toEqual([chord_session(now - 9000, "blue"), chord_session(now - 5000)]);
        // No note history is created until the mode is used.
        expect(await stored(page, NOTE_HISTORY_KEY)).toBeNull();

        const state = await stored(page, "cim_state");
        expect(state.profiles["100"].trainer_mode).toBe("chords");
        expect(state.profiles["100"].current_chord).toBe("yellow");
    });

    test("stored state with an unknown mode or note level falls back to the defaults",
         async ({ page }) => {
        await goto_app(page);
        await page.evaluate(() => {
            const state = JSON.parse(localStorage.getItem("cim_state"));
            state.profiles["100"].trainer_mode = "intervals";
            state.profiles["100"].current_note_level = "mauve";
            localStorage.setItem("cim_state", JSON.stringify(state));
        });
        await page.reload();
        await wait_for_app(page);

        await expect(page.locator(MODE_SELECTOR)).toHaveValue("chords");
        await expect(page.locator("#flag-holder .flag-wrapper.visible")).toHaveCount(2);
        await page.locator(MODE_SELECTOR).selectOption("single_notes");
        await expect(page.locator("#chord-selector")).toHaveValue("red");
        await expect(page.locator(`${TARGETS}.visible`)).toHaveCount(3);
    });

    test("a backup round trip restores the mode and the note sessions", async ({ page }) => {
        await goto_app(page);
        await page.locator(MODE_SELECTOR).selectOption("single_notes");
        await page.locator("#chord-selector").selectOption("yellow");
        await answer_note(page, { first: true, correct: true });
        await answer_note(page, { first: false, correct: false });
        await page.locator("#reset-button").click();
        await unlock_import_export(page);

        const download_event = page.waitForEvent("download");
        await page.locator("#download-link").click();
        const download = await download_event;
        const backup = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
        expect(backup.state.profiles["100"].trainer_mode).toBe("single_notes");
        const exported_sessions = sessions_with_answers(backup.note_history, 100);
        expect(exported_sessions).toHaveLength(1);
        expect(exported_sessions[0]).toMatchObject({
            trainer_mode: "single_notes", identifications: 2, correct: 1 });
        expect(sessions_with_answers(backup.history, 100)).toEqual([]);

        // Start over on a blank device and restore the backup.
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await wait_for_app(page);
        await expect(page.locator(MODE_SELECTOR)).toHaveValue("chords");
        await unlock_import_export(page);
        await upload_backup(page, backup);
        await expect(page.locator("#import-state-container")).toHaveClass(/visible/);
        // The note session counts in the summary of what will be imported.
        await expect(page.locator("#import-followup-description"))
            .toContainText("1 completed session");
        await page.locator("#replace-import-button").click();
        await wait_for_app(page);

        await expect(page.locator(MODE_SELECTOR)).toHaveValue("single_notes");
        await expect(page.locator("#chord-selector")).toHaveValue("yellow");
        await expect(page.locator(`${TARGETS}.visible`)).toHaveCount(5);
        expect(sessions_with_answers(await stored(page, NOTE_HISTORY_KEY), 100))
            .toEqual(exported_sessions);

        // Merging the same backup again does not duplicate the session.
        await unlock_import_export(page);
        await upload_backup(page, backup);
        await page.locator("#merge-import-button").click();
        await wait_for_app(page);
        expect(sessions_with_answers(await stored(page, NOTE_HISTORY_KEY), 100))
            .toEqual(exported_sessions);
    });

    for (const action of ["merge", "replace"]) {
        test(`a backup from before the mode existed keeps note sessions on ${action}`,
             async ({ page }) => {
            await goto_app(page);
            const now = Math.floor(Date.now() / 1000);
            const local_note_history = { 100: { red: [note_session(now - 4000)] } };
            await page.evaluate(({ local_note_history }) => {
                localStorage.setItem(
                    "cim_note_session_history", JSON.stringify(local_note_history));
            }, { local_note_history });
            await page.reload();
            await wait_for_app(page);
            await unlock_import_export(page);

            const state = await stored(page, "cim_state");
            const old_profile = structuredClone(state.profiles["100"]);
            old_profile.current_chord = "blue";
            old_profile.stats.updated_time = now + 100;
            delete old_profile.trainer_mode;
            delete old_profile.current_note_level;
            delete old_profile.note_trainer_stats;
            const old_state = { ...structuredClone(state), profiles: { 100: old_profile } };
            delete old_state.current_note_level;
            await upload_backup(page, {
                format_version: 1,
                exported_at: now + 100,
                state: old_state,
                history: { 100: { blue: [chord_session(now - 8000, "blue")] } },
            });
            await expect(page.locator("#import-state-container")).toHaveClass(/visible/);
            await page.locator(`#${action}-import-button`).click();
            await wait_for_app(page);

            await expect(page.locator(MODE_SELECTOR)).toHaveValue("chords");
            await expect(page.locator("#chord-selector")).toHaveValue("blue");
            expect(sessions_with_answers(await stored(page, "cim_session_history"), 100))
                .toEqual([chord_session(now - 8000, "blue")]);
            expect(sessions_with_answers(await stored(page, NOTE_HISTORY_KEY), 100))
                .toEqual([note_session(now - 4000)]);

            // The kept note sessions are still listed in the statistics.
            await page.locator(MODE_SELECTOR).selectOption("single_notes");
            await page.locator("#stats-history-trigger").click();
            await expect(page.locator(
                "#stats-history-container .stats-history-item.single-note-session"))
                .toHaveCount(1);
        });
    }

    test("backups with invalid mode data are rejected", async ({ page }) => {
        await goto_app(page);
        await unlock_import_export(page);
        const before = {
            state: await stored(page, "cim_state"),
            history: await stored(page, "cim_session_history"),
        };

        const with_profile_field = (field, value) => {
            const state = structuredClone(before.state);
            state.profiles["100"][field] = value;
            return { state, history: {} };
        };
        const cases = [
            [with_profile_field("trainer_mode", "intervals"),
             'Profile "Guest" (ID 100): `trainer_mode` must be one of `chords`, ' +
             '`single_notes`; got "intervals".'],
            [with_profile_field("current_note_level", "mauve"),
             '`current_note_level` must be one of'],
            [with_profile_field("note_trainer_stats", [1, 2]),
             '`note_trainer_stats` must be an object; got [1,2].'],
            [{ state: before.state, history: {}, note_history: [] },
             "The backup's single note session history is invalid."],
            [{ state: before.state, history: {}, note_history: { 100: { red: "many" } } },
             'Single note session history for profile ID 100, chord `red` must be an array; ' +
             'got "many".'],
        ];

        for (const [backup, message] of cases) {
            const dialog = page.waitForEvent("dialog");
            await upload_backup(page, backup);
            const alert = await dialog;
            expect(alert.message()).toContain(message);
            await alert.dismiss();
            await expect(page.locator("#import-state-container")).not.toHaveClass(/visible/);
        }

        expect(await stored(page, "cim_state")).toEqual(before.state);
        expect(await stored(page, "cim_session_history")).toEqual(before.history);
        expect(await stored(page, NOTE_HISTORY_KEY)).toBeNull();
    });
});
