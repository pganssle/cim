import { test, expect, goto_app } from "./fixtures/audio.js";
import { answer_rounds } from "./fixtures/flows.js";

test.describe("Changing levels", () => {
    test("the chord selection survives a reload", async ({ page }) => {
        await goto_app(page);

        await page.locator("#chord-selector").selectOption("blue");
        await expect(page.locator("#flag-holder .flag-wrapper.visible")).toHaveCount(3);

        await page.reload();
        await expect(page.locator("#chord-selector")).toHaveValue("blue");
        await expect(page.locator("#flag-holder .flag-wrapper.visible")).toHaveCount(3);
    });

    test("each level keeps its own session while switching", async ({ page }) => {
        await goto_app(page);
        await answer_rounds(page, 2, true);
        await expect(page.locator("#stats-total")).toHaveText("2");

        // Switching levels starts from a clean sheet on the new level.
        await page.locator("#chord-selector").selectOption("blue");
        await expect(page.locator("#flag-holder .flag-wrapper.visible")).toHaveCount(3);
        await expect(page.locator("#stats-total")).toHaveText("0");
        await answer_rounds(page, 1, true);
        await expect(page.locator("#stats-total")).toHaveText("1");

        // Each level's unfinished session is resumed when coming back to it.
        await page.locator("#chord-selector").selectOption("yellow");
        await expect(page.locator("#flag-holder .flag-wrapper.visible")).toHaveCount(2);
        await expect(page.locator("#stats-total")).toHaveText("2");

        await page.locator("#chord-selector").selectOption("blue");
        await expect(page.locator("#stats-total")).toHaveText("1");
    });

    test("a reset session is not resumed after switching levels", async ({ page }) => {
        await goto_app(page);
        await answer_rounds(page, 1, true);
        await page.locator("#reset-button").click();
        await expect(page.locator("#stats-total")).toHaveText("0");

        await page.locator("#chord-selector").selectOption("blue");
        await page.locator("#chord-selector").selectOption("yellow");
        await expect(page.locator("#stats-total")).toHaveText("0");
    });
});

// Measures every displayed chord note against the flag it is drawn in:
// how far its shape is from square, and how far it sticks out past the
// flag's border (zero or negative when it is inside).
function measure_chord_notes(page) {
    return page.evaluate(() => {
        const measurements = [];
        for (const flag of document.querySelectorAll(
            "#flag-holder .flag-wrapper.visible .flag")) {
            const flag_rect = flag.getBoundingClientRect();
            for (const note of flag.querySelectorAll(".note-wrapper .note")) {
                const rect = note.getBoundingClientRect();
                measurements.push({
                    note: `${flag.parentElement.dataset.color} ${note.parentElement.className}`,
                    width: rect.width,
                    squareness: Math.abs(rect.width - rect.height),
                    overhang: Math.max(
                        flag_rect.left - rect.left, rect.right - flag_rect.right,
                        flag_rect.top - rect.top, rect.bottom - flag_rect.bottom),
                });
            }
        }
        return measurements;
    });
}

test.describe("Chord notes on a small phone", () => {
    test.use({ viewport: { width: 320, height: 568 } });

    test("the note shapes keep their proportions and stay inside their flags",
         async ({ page }) => {
        await goto_app(page);
        await page.evaluate(() => {
            const state = JSON.parse(localStorage.getItem("cim_state"));
            const profile = state.profiles[state.current_profile];
            profile.show_chord_mode = "always";
            profile.reveal_chord_mode = "always";
            profile.chord_display_mode = "shapes_and_letters";
            localStorage.setItem("cim_state", JSON.stringify(state));
        });
        await page.reload();
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);

        // The flags get narrower as levels add chords: one column at first,
        // then two, then three from the tenth chord (gray) on, where three
        // shapes at their full size no longer fit side by side.
        for (const [level, flag_count] of [
            ["yellow", 2], ["black", 4], ["brown", 9], ["gray", 10], ["skyblue", 14],
        ]) {
            await page.locator("#chord-selector").selectOption(level);
            await expect(page.locator("#flag-holder .flag-wrapper.visible"))
                .toHaveCount(flag_count);

            const measurements = await measure_chord_notes(page);
            expect(measurements).toHaveLength(3 * flag_count);
            // The tolerances are a full pixel so that sub-pixel layout
            // differences between browsers don't matter; the defects this
            // guards against were all several pixels.
            for (const measurement of measurements) {
                expect(measurement.width, measurement.note).toBeGreaterThan(10);
                expect(measurement.squareness, measurement.note).toBeLessThan(1);
                expect(measurement.overhang, measurement.note).toBeLessThan(1);
            }
        }
    });
});
