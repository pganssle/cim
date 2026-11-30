import {
    test, expect, goto_app, play_and_wait, wait_for_note_played, pause_clock, audio_starts,
} from "./fixtures/audio.js";
import { add_profile } from "./fixtures/flows.js";

// Creates and switches to a profile whose single note trainer fires after
// every guess. The dialog route (see add_profile) keeps the
// profile-creation path under test: new_profile_from_values used to drop
// the single note settings entirely, which silently disabled the trainer
// for dialog-created profiles.
function add_always_notes_profile(page) {
    return add_profile(page, {
        name: "Notey",
        icon: "npis-bolt",
        single_note_mode: "always",
        single_note_correctness_mode: "always",
    });
}

async function guess_correct_flag(page) {
    await play_and_wait(page);
    const correct_color = await page.evaluate("_CORRECT_COLOR");
    await page.locator(`#${correct_color}-flag .flag`).click();
}

async function open_single_note_trainer(page) {
    await guess_correct_flag(page);
    await expect(page.locator("#single-note-trainer")).toHaveClass(/visible/);
    await wait_for_note_played(page);
}

test.describe("Single note trainer", () => {
    test("follows a guess and plays a note", async ({ page }) => {
        await goto_app(page);
        await add_always_notes_profile(page);

        await play_and_wait(page);
        const starts_before_guess = await audio_starts(page);
        const correct_color = await page.evaluate("_CORRECT_COLOR");
        await page.locator(`#${correct_color}-flag .flag`).click();

        await expect(page.locator("#single-note-trainer")).toHaveClass(/visible/);
        // Only the notes of the guessed chord are offered as choices.
        await expect(page.locator("#single-note-selector-container .note-target.visible"))
            .toHaveCount(3);
        // The note to identify actually sounds.
        await expect.poll(() => audio_starts(page), { timeout: 15000 })
            .toBeGreaterThan(starts_before_guess);

        // The next-chord button stays locked until the note round is finished.
        await expect(page.locator("#next-chord")).toHaveClass(/deactivated/);
    });

    test("identifying the note correctly updates the note stats", async ({ page }) => {
        await goto_app(page);
        await add_always_notes_profile(page);
        await open_single_note_trainer(page);

        const correct_note = await page.evaluate("_CORRECT_NOTE");
        await page.locator(`#single-note-selector-container [data-note="${correct_note}"]`).click();

        await expect(page.locator(`[data-note="${correct_note}"]`)).toHaveClass(/note-correct/);
        await expect(page.locator("#sn-stats-display")).toHaveClass(/visible/);
        await expect(page.locator("#note-stats-correct")).toHaveText("1");
        await expect(page.locator("#note-stats-total")).toHaveText("1");

        await expect(page.locator("#sn-note-done-button")).not.toHaveClass(/deactivated/);
        await page.locator("#sn-note-done-button").click();
        await expect(page.locator("#single-note-trainer")).not.toHaveClass(/visible/);
        await expect(page.locator("#next-chord")).not.toHaveClass(/deactivated/);
    });

    test("a note can only be chosen once it has mostly played", async ({ page }) => {
        await goto_app(page);
        await add_always_notes_profile(page);
        await pause_clock(page);
        await guess_correct_flag(page);
        await expect(page.locator("#single-note-trainer")).toHaveClass(/visible/);

        const { correct_note, duration } = await page.evaluate(() => ({
            correct_note: _CORRECT_NOTE,
            duration: _CURRENT_NOTE_AUDIO[1],
        }));
        const note = page.locator(`#single-note-selector-container [data-note="${correct_note}"]`);
        const done_button = page.locator("#sn-note-done-button");
        const expect_locked = async () => {
            await note.click();
            await expect(note).not.toHaveClass(/note-correct/);
            await expect(done_button).toHaveClass(/deactivated/);
        };

        // The trainer waits 500 ms before playing the note.
        await expect_locked();
        const starts_before_note = await audio_starts(page);
        await page.clock.runFor(500);
        await expect.poll(() => audio_starts(page)).toBeGreaterThan(starts_before_note);

        // Choices unlock 80% of the way through the note.
        await expect_locked();
        await page.clock.runFor(duration * 800 - 100);
        await expect_locked();
        await page.clock.runFor(200);

        // Replaying an unlocked note must not lock the choices again.
        await page.locator("#sn-play-again-button").click();
        await note.click();
        await expect(note).toHaveClass(/note-correct/);
        await expect(page.locator("#note-stats-correct")).toHaveText("1");
        await expect(done_button).not.toHaveClass(/deactivated/);
    });

    test("a wrong note is marked and the correct one revealed", async ({ page }) => {
        await goto_app(page);
        await add_always_notes_profile(page);
        await open_single_note_trainer(page);

        const { correct_note, wrong_note } = await page.evaluate(() => ({
            correct_note: _CORRECT_NOTE,
            wrong_note: CHORDS_TONE[_CORRECT_COLOR].find((note) => note !== _CORRECT_NOTE),
        }));
        await page.locator(`#single-note-selector-container [data-note="${wrong_note}"]`).click();

        await expect(page.locator(`[data-note="${wrong_note}"]`)).toHaveClass(/note-incorrect/);
        await expect(page.locator(`[data-note="${correct_note}"]`)).toHaveClass(/note-correct/);
        await expect(page.locator("#note-stats-correct")).toHaveText("0");
        await expect(page.locator("#note-stats-total")).toHaveText("1");
    });

    test("the default mode only trains white chords at black levels", async ({ page }) => {
        await goto_app(page);

        // "gray" is the first black-chord level; the default settings are
        // white_only_on_black + only_correct.
        await page.locator("#chord-selector").selectOption("gray");
        await play_and_wait(page);

        // Pin the chord to a white one so the scenario is deterministic; which
        // chord gets picked is randomized and is not what this test is about.
        await page.evaluate('_CORRECT_COLOR = "red"');
        await page.locator("#red-flag .flag").click();

        await expect(page.locator("#single-note-trainer")).toHaveClass(/visible/);
        await expect(page.locator("#next-chord")).toHaveClass(/deactivated/);
    });

    test("the default mode skips black chords at black levels", async ({ page }) => {
        await goto_app(page);

        await page.locator("#chord-selector").selectOption("gray");
        await play_and_wait(page);

        await page.evaluate('_CORRECT_COLOR = "gray"');
        await page.locator("#gray-flag .flag").click();

        await expect(page.locator("#stats-total")).toHaveText("1");
        await expect(page.locator("#single-note-trainer")).not.toHaveClass(/visible/);
        await expect(page.locator("#next-chord")).not.toHaveClass(/deactivated/);
    });
});
