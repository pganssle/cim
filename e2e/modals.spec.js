import { test, expect, goto_app } from "./fixtures/audio.js";
import { answer_rounds, add_profile } from "./fixtures/flows.js";
import { expect_no_red_dot, expect_red_dot } from "./fixtures/visual.js";

// Clicks just outside the left edge of the given element, at its vertical
// middle. How much of the page the modal covers varies between browser
// engines, so the point is computed from its actual geometry.
async function click_outside(page, locator) {
    const box = await locator.boundingBox();
    await page.mouse.click(Math.max(box.x - 10, 1), box.y + box.height / 2);
}

test.describe("Informational modal", () => {
    test("opens from its trigger and describes the method", async ({ page }) => {
        await goto_app(page);

        await page.locator("#i-infobox-trigger").click();
        await expect(page.locator("#i-infobox")).toHaveClass(/visible/);
        await expect(page.locator("#i-infobox")).toContainText("Eguchi");
    });

    test("includes What's New and the GitHub link in the updated introduction", async ({ page }) => {
        await goto_app(page);

        await expect(page.locator("#changelog-trigger")).toHaveCount(0);
        await page.locator("#i-infobox-trigger").click();

        const first_paragraph = page.locator("#i-infobox-content > p").first();
        await expect(first_paragraph).toContainText(
            "The code is open source and developed on GitHub");
        await expect(first_paragraph.locator("a[href='https://github.com/pganssle/cim']"))
            .toHaveText("on GitHub");
        await expect(first_paragraph.locator("a[href='THIRD_PARTY_NOTICES.html']"))
            .toHaveText("third-party notices");
        await expect(page.locator("#i-infobox")).not.toContainText("early alpha");
        await expect(page.locator("#changelog-section > h2")).toHaveText("What's New");
        const newest_date = await page.locator(
            "#changelog-section .changelog-entries > h3").first().textContent();
        expect(newest_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        await expect(page.locator("#i-infobox-trigger-container"))
            .toHaveAttribute("data-newest-date", newest_date);
        await expect(page.locator("#changelog-section .changelog-entries > h2").first())
            .toBeVisible();

        const changelog = page.locator(".changelog-container");
        await expect(changelog).toContainText("What's New");
        await expect.poll(async () => {
            const introduction_size = Number.parseFloat(
                await first_paragraph.evaluate((element) => getComputedStyle(element).fontSize));
            const changelog_size = Number.parseFloat(
                await changelog.evaluate((element) => getComputedStyle(element).fontSize));
            return changelog_size < introduction_size;
        }).toBe(true);
    });

    test("shows the news badge on a first visit until What's New is visible", async ({ page }) => {
        await page.setViewportSize({ width: 800, height: 400 });
        await goto_app(page);

        const trigger_container = page.locator("#i-infobox-trigger-container");
        const trigger = page.locator("#i-infobox-trigger");
        await expect(trigger_container).toHaveClass(/has-updates/);
        await expect_red_dot(trigger);
        await expect.poll(() => page.evaluate(() =>
            JSON.parse(localStorage.getItem("cim_state")).changelog_last_read_date))
            .toBe(null);

        await page.locator("#i-infobox-trigger").click();
        await expect(page.locator("#i-infobox")).toHaveClass(/visible/);
        await expect(page.locator("#changelog-scroll-hint")).toHaveClass(/visible/);
        await expect(trigger_container).toHaveClass(/has-updates/);
        await expect_red_dot(trigger);

        const scroll_content = page.locator("#i-infobox-content");
        await expect.poll(() => scroll_content.evaluate(
            (element) => element.scrollHeight > element.clientHeight)).toBe(true);
        await page.locator("#changelog-scroll-hint").click();

        await expect(page.locator("#changelog-section > h2")).toBeInViewport();
        await expect(trigger_container).not.toHaveClass(/has-updates/);
        await expect_no_red_dot(trigger);
        await expect(page.locator("#changelog-scroll-hint")).not.toHaveClass(/visible/);
        await expect.poll(() => page.evaluate(() =>
            JSON.parse(localStorage.getItem("cim_state")).changelog_last_read_date))
            .toBe(await trigger_container.getAttribute("data-newest-date"));

        await page.reload();
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
        await expect(trigger_container).not.toHaveClass(/has-updates/);
        await expect_no_red_dot(trigger);
    });

    test("shows the news badge only on the information icon in the mobile menu", async ({ page }) => {
        await page.setViewportSize({ width: 600, height: 800 });
        await goto_app(page);

        const trigger_container = page.locator("#i-infobox-trigger-container");
        const trigger = page.locator("#i-infobox-trigger");
        const hamburger = page.locator("#hamburger-link");

        await expect(trigger_container).toHaveClass(/has-updates/);
        await expect(trigger).toBeHidden();
        await expect_no_red_dot(hamburger);

        await hamburger.click();

        await expect(page.locator("#menu-container")).toHaveClass(/visible/);
        await expect_red_dot(trigger);
        await expect_no_red_dot(hamburger);
    });

    test("clicking elsewhere closes it", async ({ page }) => {
        await goto_app(page);

        await page.locator("#i-infobox-trigger").click();
        await expect(page.locator("#i-infobox")).toHaveClass(/visible/);

        await click_outside(page, page.locator("#i-infobox"));
        await expect(page.locator("#i-infobox")).not.toHaveClass(/visible/);
    });

    test("opening another modal closes it", async ({ page }) => {
        await goto_app(page);

        await page.locator("#i-infobox-trigger").click();
        await expect(page.locator("#i-infobox")).toHaveClass(/visible/);

        // The open infobox overlays the menu triggers, so a real pointer
        // cannot reach them while it is open (arguably a UI quirk). Dispatch
        // the click directly to exercise the one-modal-at-a-time logic.
        await page.locator("#trainer-infobox-trigger").dispatchEvent("click");
        await expect(page.locator("#trainer-infobox")).toHaveClass(/visible/);
        await expect(page.locator("#i-infobox")).not.toHaveClass(/visible/);
    });
});

test.describe("Stats history", () => {
    test("starts out empty", async ({ page }) => {
        await goto_app(page);

        await page.locator("#stats-history-trigger").click();
        await expect(page.locator("#stats-history-container")).toHaveClass(/visible/);
        await expect(page.locator(".stats-history-item")).toHaveCount(0);
    });

    test("shows a finished session", async ({ page }) => {
        await goto_app(page);
        await answer_rounds(page, 1, true);
        await page.locator("#reset-button").click();

        await page.locator("#stats-history-trigger").click();
        await expect(page.locator("#stats-history-container")).toHaveClass(/visible/);

        const item = page.locator(".stats-history-item");
        await expect(item).toHaveCount(1);
        await expect(item.locator(".stats-color")).toHaveClass(/yellow/);
        await expect(item.locator(".session-stats")).toContainText("1 / 1 (100.0%)");
        await expect(item.locator(".stats-date")).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
        // 100% maps to the highest neutral reaction level.
        await expect(item.locator(".session-emoji")).toHaveText("😸");
    });

    test("includes the session in progress", async ({ page }) => {
        await goto_app(page);
        await answer_rounds(page, 2, true);

        await page.locator("#stats-history-trigger").click();
        await expect(page.locator("#stats-today")).toHaveText("Today: 0 sessions completed");
        await expect(page.locator(".stats-summary-sessions")).toHaveText("1 (0 completed)");
        await expect(page.locator(".stats-history-item")).toHaveCount(1);
        await expect(page.locator(".stats-history-item .session-stats"))
            .toContainText("2 / 2 (100.0%)");
    });

    test("shows note results when a session had the follow-on", async ({ page }) => {
        await goto_app(page);
        await add_profile(page, {
            name: "Notey",
            single_note_mode: "always",
            single_note_correctness_mode: "always",
        });

        // One correct chord answer followed by a correct note answer.
        await answer_rounds(page, 1, true);
        await expect(page.locator("#single-note-trainer")).toHaveClass(/visible/);
        await page.waitForFunction("_NOTE_AUDIO_PLAYED === true", null, { timeout: 15000 });
        const correct_note = await page.evaluate("_CORRECT_NOTE");
        await page.locator(`#single-note-selector-container [data-note="${correct_note}"]`).click();
        await page.locator("#sn-note-done-button").click();
        await page.locator("#reset-button").click();

        await page.locator("#stats-history-trigger").click();

        const item = page.locator(".stats-history-item");
        await expect(item).toHaveCount(1);
        await expect(item.locator(".session-stats")).toContainText("1 / 1 (100.0%)");
        await expect(item.locator(".sn-session-stats")).toContainText("♪ 1 / 1 (100.0%)");
    });

    test("shows a mix of levels, follow-ons, and reactions", async ({ page }) => {
        await goto_app(page);

        // Three finished sessions on different levels: a perfect yellow one
        // in the old format (no note stats at all), a failed blue one with a
        // note follow-on, and a middling green one whose follow-on never ran.
        await page.evaluate(() => {
            const now = Date.now() / 1000;
            function make_session(chord, age, correct, identifications, notes) {
                const session = {
                    current_chord: chord,
                    start_time: now - age - 60,
                    updated_time: now - age,
                    correct: correct,
                    identifications: identifications,
                    done: true,
                    confusion_matrix: {},
                };
                if (notes !== undefined) {
                    session.notes = notes;
                }
                return session;
            }
            const history = {
                100: {
                    yellow: [make_session("yellow", 200, 10, 10)],
                    blue: [make_session("blue", 100, 0, 10,
                        { correct: 5, identifications: 10, confusion_matrix: {} })],
                    green: [make_session("green", 300, 7, 10,
                        { correct: 0, identifications: 0, confusion_matrix: {} })],
                },
            };
            localStorage.setItem("cim_session_history", JSON.stringify(history));
        });
        await page.reload();
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);

        await page.locator("#stats-history-trigger").click();
        // The sessions are minutes old, which may be on either side of
        // midnight, so look at them in a period that has no boundaries.
        await page.locator("#stats-period-all").click();
        const items = page.locator(".stats-history-item");
        await expect(items).toHaveCount(3);

        // Sessions are sorted most recent first: blue, yellow, green.
        await expect(items.nth(0).locator(".stats-color")).toHaveClass(/blue/);
        await expect(items.nth(1).locator(".stats-color")).toHaveClass(/yellow/);
        await expect(items.nth(2).locator(".stats-color")).toHaveClass(/green/);

        // Only the blue session ran the follow-on, so only it gets a note
        // stats line; the green session's zero-identification note tally is
        // not shown.
        await expect(page.locator(".sn-session-stats")).toHaveCount(1);
        await expect(items.nth(0).locator(".session-stats")).toContainText("0 / 10 (0.0%)");
        await expect(items.nth(0).locator(".sn-session-stats")).toContainText("♪ 5 / 10 (50.0%)");

        // Each session's percentage maps to its own reaction emoji.
        await expect(items.nth(0).locator(".session-emoji")).toHaveText("😿");
        await expect(items.nth(1).locator(".session-emoji")).toHaveText("😸");
        await expect(items.nth(2).locator(".session-emoji")).toHaveText("🐱");
    });
});

// Seeds the guest profile's session history and opens the statistics modal
// with the clock fixed at `now`. Sessions are given as local times, so these
// tests pin the time zone as well.
async function open_stats_at(page, now, sessions) {
    await page.clock.setFixedTime(new Date(now));
    await goto_app(page);
    const history = {};
    for (const { at, minutes = 4, ...fields } of sessions) {
        const start_time = new Date(at).getTime() / 1000;
        const session = { start_time, updated_time: start_time + 60 * minutes, ...fields };
        (history[session.current_chord] ??= []).push(session);
    }
    await page.evaluate((stored) => {
        localStorage.setItem("cim_session_history", JSON.stringify({ 100: stored }));
    }, history);
    await page.reload();
    await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
    // On narrow screens the trigger is inside the collapsed menu.
    if (await page.locator("#hamburger-link").isVisible()) {
        await page.locator("#hamburger-link").click();
    }
    await page.locator("#stats-history-trigger").click();
    await expect(page.locator("#stats-history-container")).toHaveClass(/visible/);
}

function matrix_cell(scope, played, chosen) {
    return scope.locator(`tr[data-played="${played}"] td[data-chosen="${chosen}"]`);
}

test.describe("Stats by period", () => {
    // A zone behind UTC, so that late evening local time is already the next
    // day in UTC: periods have to follow the local calendar.
    test.use({ timezoneId: "America/New_York" });

    // 2026-11-25 is a Wednesday; the week it is in started on Monday the 23rd.
    const NOW = "2026-11-25T15:00:00-05:00";
    const SESSIONS = [
        // Three weeks ago, with an empty week between it and the next one.
        { at: "2026-11-03T10:00:00-05:00", current_chord: "yellow", done: true,
          correct: 10, identifications: 25,
          confusion_matrix: { red: { red: 5, yellow: 8 }, yellow: { yellow: 5, red: 7 } } },
        // The last minutes of last week, with only the tallies stored: no
        // confusion matrix, note tally, or "done" flag. (It is not at the
        // level being played because the chord weighting reads the matrices
        // of recent sessions at that level and does not expect one to be
        // missing.)
        { at: "2026-11-22T23:50:00-05:00", current_chord: "blue",
          correct: 25, identifications: 25 },
        // Monday of this week, at a higher level and with a note follow-on.
        { at: "2026-11-23T10:00:00-05:00", current_chord: "black", done: true,
          correct: 15, identifications: 25,
          confusion_matrix: { red: { red: 10 }, black: { black: 5, blue: 10 } },
          notes: { correct: 4, identifications: 5, confusion_matrix: {} } },
        // Late yesterday evening, which is already today in UTC.
        { at: "2026-11-24T23:30:00-05:00", current_chord: "yellow", done: true,
          correct: 25, identifications: 25,
          confusion_matrix: { red: { red: 13 }, yellow: { yellow: 12 } } },
        // Just after midnight today, abandoned after five answers.
        { at: "2026-11-25T00:10:00-05:00", current_chord: "blue", done: true,
          correct: 3, identifications: 5,
          confusion_matrix: { blue: { blue: 3, red: 2 } } },
        { at: "2026-11-25T09:00:00-05:00", current_chord: "blue", done: true,
          correct: 20, identifications: 25,
          confusion_matrix: {
              red: { red: 8 },
              yellow: { yellow: 7, red: 2 },
              blue: { blue: 5, yellow: 3 },
          } },
    ];

    test("shows today's sessions and how many were completed", async ({ page }) => {
        await open_stats_at(page, NOW, SESSIONS);

        // The abandoned session is listed but does not count as completed.
        await expect(page.locator("#stats-today")).toHaveText("Today: 1 session completed");
        await expect(page.locator("#stats-period-day")).toHaveClass(/selected/);
        await expect(page.locator("#stats-period-label")).toHaveText("Today");
        await expect(page.locator(".stats-summary-sessions")).toHaveText("2 (1 completed)");
        await expect(page.locator(".stats-summary-chords")).toHaveText("23 / 30 (76.7%)");
        await expect(page.locator(".stats-summary-notes")).toHaveCount(0);
        await expect(page.locator(".stats-history-item")).toHaveCount(2);
        await expect(page.locator(".stats-history-item .stats-date"))
            .toHaveText(["2026-11-25 09:00", "2026-11-25 00:10"]);

        // The matrix merges both sessions and has only this level's chords.
        const matrix = page.locator("#stats-period-matrix");
        await expect(matrix.locator("tbody tr")).toHaveCount(3);
        await expect(matrix.locator("thead th .matrix-swatch")).toHaveClass(
            [/\bred\b/, /\byellow\b/, /\bblue\b/]);
        await expect(matrix_cell(matrix, "blue", "blue")).toHaveText("8");
        await expect(matrix_cell(matrix, "blue", "blue")).toHaveClass(/matrix-correct/);
        await expect(matrix_cell(matrix, "blue", "red")).toHaveText("2");
        await expect(matrix_cell(matrix, "blue", "yellow")).toHaveText("3");
        await expect(matrix_cell(matrix, "blue", "yellow")).toHaveClass(/matrix-confused/);
        await expect(matrix_cell(matrix, "yellow", "blue")).toHaveText("");
        await expect(matrix.locator("tr[data-played='blue'] .matrix-accuracy")).toHaveText("62");
        await expect(matrix.locator("tr[data-played='red'] .matrix-accuracy")).toHaveText("100");
    });

    test("steps through earlier days, skipping days without sessions", async ({ page }) => {
        await open_stats_at(page, NOW, SESSIONS);

        const label = page.locator("#stats-period-label");
        const previous = page.locator("#stats-period-previous");
        const next = page.locator("#stats-period-next");
        const matrix = page.locator("#stats-period-matrix");
        await expect(next).toBeDisabled();

        await previous.click();
        await expect(label).toHaveText("Yesterday");
        await expect(page.locator(".stats-summary-sessions")).toHaveText("1 (1 completed)");
        await expect(page.locator(".stats-history-item .stats-date"))
            .toHaveText(["2026-11-24 23:30"]);
        await expect(matrix.locator("tbody tr")).toHaveCount(2);
        // Today's count stays put while looking at other periods.
        await expect(page.locator("#stats-today")).toHaveText("Today: 1 session completed");

        await previous.click();
        await expect(label).toHaveText("Mon 2026-11-23");
        await expect(page.locator(".stats-summary-notes")).toHaveText("4 / 5 (80.0%)");
        await previous.click();
        await expect(label).toHaveText("Sun 2026-11-22");
        await previous.click();
        await expect(label).toHaveText("Tue 2026-11-03");
        await expect(previous).toBeDisabled();

        await next.click();
        await expect(label).toHaveText("Sun 2026-11-22");
        await next.click();
        await next.click();
        await next.click();
        await expect(label).toHaveText("Today");
        await expect(next).toBeDisabled();
        // Stepping re-renders the modal's contents without closing it.
        await expect(page.locator("#stats-history-container")).toHaveClass(/visible/);
    });

    test("aggregates by week and over all time", async ({ page }) => {
        await open_stats_at(page, NOW, SESSIONS);

        const label = page.locator("#stats-period-label");
        const previous = page.locator("#stats-period-previous");
        const matrix = page.locator("#stats-period-matrix");

        // Monday through today; Sunday night belongs to last week.
        await page.locator("#stats-period-week").click();
        await expect(label).toHaveText("This week");
        await expect(page.locator(".stats-summary-sessions"))
            .toHaveText("4 (3 completed) on 3 days");
        await expect(page.locator(".stats-summary-chords")).toHaveText("63 / 80 (78.8%)");
        await expect(page.locator(".stats-summary-notes")).toHaveText("4 / 5 (80.0%)");
        await expect(page.locator(".stats-history-item")).toHaveCount(4);
        // Sessions at three levels merge into a matrix of the highest one.
        await expect(matrix.locator("tbody tr")).toHaveCount(4);
        await expect(matrix_cell(matrix, "red", "red")).toHaveText("31");
        await expect(matrix_cell(matrix, "black", "blue")).toHaveText("10");
        await expect(matrix_cell(matrix, "blue", "yellow")).toHaveText("3");

        // Last week only has the session without a matrix.
        await previous.click();
        await expect(label).toHaveText("Last week");
        await expect(page.locator(".stats-summary-sessions")).toHaveText("1 (1 completed)");
        await expect(page.locator(".stats-summary-chords")).toHaveText("25 / 25 (100.0%)");
        await expect(matrix.locator("table")).toHaveCount(0);
        await expect(matrix).toContainText("No record of which chords were chosen.");

        // The week of the 9th had no sessions and is skipped.
        await previous.click();
        await expect(label).toHaveText("2026-11-02 – 2026-11-08");
        await expect(previous).toBeDisabled();

        await page.locator("#stats-period-all").click();
        await expect(page.locator("#stats-period-nav")).toBeHidden();
        await expect(page.locator(".stats-summary-sessions"))
            .toHaveText("6 (5 completed) on 5 days");
        await expect(page.locator(".stats-summary-chords")).toHaveText("98 / 130 (75.4%)");
        await expect(page.locator(".stats-history-item")).toHaveCount(6);
        await expect(matrix_cell(matrix, "yellow", "red")).toHaveText("9");
        await expect(matrix).toContainText("Covers 105 of 130 answers");

        // Changing the kind of period stays around the date being viewed;
        // reopening the modal goes back to the present.
        await page.locator("#stats-period-week").click();
        await expect(label).toHaveText("2026-11-02 – 2026-11-08");
        await page.locator("#stats-history-trigger").click();
        await expect(page.locator("#stats-history-container")).not.toHaveClass(/visible/);
        await page.locator("#stats-history-trigger").click();
        await expect(label).toHaveText("This week");
    });

    test("expands a session to show its own matrix", async ({ page }) => {
        await open_stats_at(page, NOW, SESSIONS);
        await page.locator("#stats-period-week").click();

        const items = page.locator(".stats-history-item");
        const newest = items.nth(0);
        await expect(newest.locator(".stats-history-detail")).toHaveCount(0);

        await newest.locator(".stats-date").click();
        const detail = newest.locator(".stats-history-detail");
        await expect(detail).toBeVisible();
        await expect(newest.locator(".stats-detail-toggle"))
            .toHaveAttribute("aria-expanded", "true");
        // Only this session's level and answers, not the week's.
        await expect(detail.locator("tbody tr")).toHaveCount(3);
        await expect(matrix_cell(detail, "red", "red")).toHaveText("8");
        await expect(matrix_cell(detail, "blue", "yellow")).toHaveText("3");
        await expect(matrix_cell(detail, "blue", "red")).toHaveText("");
        await expect(page.locator("#stats-history-container")).toHaveClass(/visible/);

        // Clicking inside the matrix leaves it open; the toggle closes it.
        await matrix_cell(detail, "red", "red").click();
        await expect(detail).toBeVisible();
        await newest.locator(".stats-detail-toggle").click();
        await expect(detail).toBeHidden();
        await expect(newest.locator(".stats-detail-toggle"))
            .toHaveAttribute("aria-expanded", "false");

        // The session at the black level has a fourth chord, and is opened
        // from the keyboard.
        const monday = items.nth(3);
        await monday.locator(".stats-detail-toggle").press("Enter");
        await expect(monday.locator(".stats-history-detail tbody tr")).toHaveCount(4);
        await expect(matrix_cell(monday, "black", "blue")).toHaveText("10");
    });

    test("reads malformed and old-format sessions without changing them", async ({ page }) => {
        await open_stats_at(page, NOW, [
            // No start time, matrix, note tally, or "done" flag.
            { at: "2026-11-25T08:00:00-05:00", start_time: undefined, current_chord: "blue",
              correct: 20, identifications: 25 },
            // A matrix with a chord that no longer exists and junk counts,
            // and no count of correct answers.
            { at: "2026-11-25T09:00:00-05:00", current_chord: "green", done: true,
              identifications: 10, notes: null,
              confusion_matrix: {
                  red: { red: 4, teal: 1, blue: "2", yellow: null },
                  teal: { red: 3 },
                  blue: null,
                  green: 7,
              } },
            // A level that no longer exists.
            { at: "2026-11-25T10:00:00-05:00", current_chord: "teal", done: true,
              correct: 1, identifications: 2, confusion_matrix: { red: { red: 1, yellow: 1 } } },
        ]);
        const stored = await page.evaluate(() => localStorage.getItem("cim_session_history"));

        await expect(page.locator("#stats-today")).toHaveText("Today: 1 session completed");
        await expect(page.locator(".stats-summary-sessions")).toHaveText("3 (1 completed)");
        await expect(page.locator(".stats-summary-chords")).toHaveText("21 / 37 (56.8%)");
        await expect(page.locator(".stats-history-item .stats-date")).toHaveText(
            ["2026-11-25 10:00", "2026-11-25 09:00", "2026-11-25 08:04"]);

        // The matrix has the chords of the highest known level, and only
        // the counts that can be attributed to known chords.
        const matrix = page.locator("#stats-period-matrix");
        await expect(matrix.locator("tbody tr")).toHaveCount(5);
        await expect(matrix_cell(matrix, "red", "red")).toHaveText("5");
        await expect(matrix_cell(matrix, "red", "blue")).toHaveText("2");
        await expect(matrix_cell(matrix, "red", "yellow")).toHaveText("1");
        await expect(matrix.locator("tr[data-played='green'] .matrix-accuracy")).toHaveText("–");
        await expect(matrix).toContainText("Covers 8 of 37 answers");

        const items = page.locator(".stats-history-item");
        for (let i = 0; i < 3; i++) {
            await items.nth(i).locator(".stats-detail-toggle").click();
            await expect(items.nth(i).locator(".stats-history-detail")).toBeVisible();
        }
        await expect(items.nth(0).locator(".stats-history-detail tbody tr")).toHaveCount(2);
        await expect(items.nth(2).locator(".stats-history-detail"))
            .toContainText("No record of which chords were chosen.");

        await page.locator("#stats-period-week").click();
        await page.locator("#stats-period-all").click();
        await expect(items).toHaveCount(3);
        expect(await page.evaluate(() => localStorage.getItem("cim_session_history")))
            .toBe(stored);
    });

    test("fits a phone screen at the highest level", async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const chords = ["red", "yellow", "blue", "black", "green", "orange", "purple", "pink",
                        "brown", "gray", "tan", "lightgreen", "lightpurple", "skyblue"];
        const confusion_matrix = Object.fromEntries(chords.map((chord, i) =>
            [chord, { [chord]: 120, [chords[(i + 1) % chords.length]]: 15 }]));
        await open_stats_at(page, NOW, [
            { at: "2026-11-25T09:00:00-05:00", current_chord: "skyblue", done: true,
              correct: 1680, identifications: 1890, confusion_matrix },
        ]);

        const matrix = page.locator("#stats-period-matrix");
        await expect(matrix.locator("tbody tr")).toHaveCount(14);
        await page.locator(".stats-history-item .stats-detail-toggle").click();

        // The modal stays within the screen, and scrolls for what does not
        // fit instead of making the page wider.
        const box = await page.locator("#stats-history-container").boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
        expect(box.y + box.height).toBeLessThanOrEqual(844);
        expect(await page.evaluate(() => document.documentElement.scrollWidth))
            .toBeLessThanOrEqual(390);
        // Three-digit counts in all fourteen columns fit without scrolling
        // sideways.
        expect(await page.locator("#stats-history-container").evaluate(
            (element) => element.scrollWidth - element.clientWidth)).toBe(0);
        expect(await matrix.locator(".confusion-matrix-scroller").evaluate(
            (element) => element.scrollWidth - element.clientWidth)).toBe(0);
    });
});
