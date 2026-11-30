import { test, expect, goto_app } from "./fixtures/audio.js";
import { add_profile, shown_note_names } from "./fixtures/flows.js";
import { expect_no_red_dot, expect_red_dot } from "./fixtures/visual.js";

async function save_settings(page, settings) {
    await page.locator("#profile-settings-trigger").click();
    await expect(page.locator("#profile-info-container")).toHaveClass(/visible/);
    for (const [selector, value] of Object.entries(settings)) {
        await page.locator(selector).selectOption(value);
    }
    await page.locator("#submit-changes-button").click();
    await expect(page.locator("#profile-info-container")).not.toHaveClass(/visible/);
}

function stored_profiles(page) {
    return page.evaluate(
        () => Object.values(JSON.parse(localStorage.getItem("cim_state")).profiles));
}

test.describe("Profiles", () => {
    test("a profile can be added, edited, and deleted", async ({ page }) => {
        await goto_app(page);
        await expect(page.locator("#profile-text")).toHaveText("Guest");

        // Add a profile through the profile pulldown.
        await page.locator("#profile-infobox-trigger").click();
        await page.locator("#profile-container .pulldown-item", { hasText: "Add Profile" }).click();
        await page.locator("#profile_name_setting").fill("Testy");
        await page.locator("#npis-truck").check();
        await page.locator("#add-user-button").click();

        // The new profile becomes the current one and survives a reload.
        await expect(page.locator("#profile-text")).toHaveText("Testy");
        await page.reload();
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
        await expect(page.locator("#profile-text")).toHaveText("Testy");

        // Change the target number through the settings dialog.
        await page.locator("#profile-settings-trigger").click();
        await expect(page.locator("#profile-info-container")).toHaveClass(/visible/);
        await page.locator("#target_number_setting").fill("30");
        await page.locator("#submit-changes-button").click();
        await expect(page.locator("#profile-info-container")).not.toHaveClass(/visible/);

        await page.locator("#profile-settings-trigger").click();
        await expect(page.locator("#target_number_setting")).toHaveValue("30");
        await page.locator("#close-add-profile-container-button").click();
        await expect(page.locator("#profile-info-container")).not.toHaveClass(/visible/);

        // Delete the profile; this falls back to the Guest profile.
        page.on("dialog", (dialog) => dialog.accept());
        await page.locator("#profile-settings-trigger").click();
        await page.locator("#delete-profile-button").click();
        await expect(page.locator("#profile-text")).toHaveText("Guest");
    });

    test("closing the settings dialog with X discards changes", async ({ page }) => {
        await goto_app(page);

        await page.locator("#profile-settings-trigger").click();
        await expect(page.locator("#profile-info-container")).toHaveClass(/visible/);
        await expect(page.locator("#target_number_setting")).toHaveValue("25");

        await page.locator("#target_number_setting").fill("42");
        await page.locator("#close-add-profile-container-button").click();
        await expect(page.locator("#profile-info-container")).not.toHaveClass(/visible/);

        await page.locator("#profile-settings-trigger").click();
        await expect(page.locator("#target_number_setting")).toHaveValue("25");
    });

    test("the guest profile cannot be renamed or deleted", async ({ page }) => {
        await goto_app(page);

        await page.locator("#profile-settings-trigger").click();
        await expect(page.locator("#profile_name_setting")).toBeDisabled();
        await expect(page.locator("#delete-profile-button")).toBeDisabled();
    });
});

test.describe("Note names", () => {
    test("solfège can be chosen per profile and survives a reload", async ({ page }) => {
        await goto_app(page);
        const level = page.locator("#chord-selector option:checked");
        const yellow_names = shown_note_names(page.locator("#yellow-flag"));

        // Letters are the default.
        await save_settings(page, { "#show-chord-name-mode-selector": "always" });
        await expect(yellow_names).toHaveText(["C", "F", "A"]);
        await expect(level).toHaveText("Level 1: Yellow (C F A)");

        await save_settings(page, { "#note-naming-selector": "solfege" });
        await expect(yellow_names).toHaveText(["Do", "Fa", "La"]);
        await expect(level).toHaveText("Level 1: Yellow (Do Fa La)");

        await page.reload();
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
        await expect(yellow_names).toHaveText(["Do", "Fa", "La"]);
        await expect(level).toHaveText("Level 1: Yellow (Do Fa La)");
        await page.locator("#profile-settings-trigger").click();
        await expect(page.locator("#note-naming-selector")).toHaveValue("solfege");
        await page.locator("#close-add-profile-container-button").click();

        // Accidentals are a suffix on the syllable.
        await page.locator("#chord-selector").selectOption("skyblue");
        await expect(level).toHaveText("Level 5: Sky Blue (Mi♭ Sol Si♭)");
        await expect(shown_note_names(page.locator("#skyblue-flag")))
            .toHaveText(["Mi♭", "Sol", "Si♭"]);
        await expect(shown_note_names(page.locator("#lightgreen-flag")))
            .toHaveText(["Mi", "Sol♯", "Si"]);

        // A new profile starts with letters; switching back restores the
        // first profile's choice.
        await add_profile(page, { name: "Lettery" });
        await save_settings(page, { "#show-chord-name-mode-selector": "always" });
        await expect(yellow_names).toHaveText(["C", "F", "A"]);
        await expect(level).toHaveText("Level 1: Yellow (C F A)");

        await page.locator("#profile-infobox-trigger").click();
        await page.locator("#profile-container .pulldown-profile", { hasText: "Guest" }).click();
        await expect(page.locator("#profile-text")).toHaveText("Guest");
        await expect(yellow_names).toHaveText(["Do", "Fa", "La"]);

        expect((await stored_profiles(page)).map((profile) => profile.note_naming).sort())
            .toEqual(["letters", "solfege"]);
    });

    test("profiles saved before the setting existed use letters", async ({ page }) => {
        await goto_app(page);
        await page.evaluate(() => {
            const state = JSON.parse(localStorage.getItem("cim_state"));
            for (const profile of Object.values(state.profiles)) {
                delete profile.note_naming;
                profile.show_chord_mode = "always";
            }
            localStorage.setItem("cim_state", JSON.stringify(state));
        });
        await page.reload();
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);

        await expect(shown_note_names(page.locator("#yellow-flag")))
            .toHaveText(["C", "F", "A"]);
        await expect(page.locator("#chord-selector option:checked"))
            .toHaveText("Level 1: Yellow (C F A)");
        expect((await stored_profiles(page)).map((profile) => profile.note_naming))
            .toEqual(["letters"]);
    });

    test("solfège names fit the note shapes on a phone", async ({ page }) => {
        await goto_app(page);
        await save_settings(page, {
            "#show-chord-name-mode-selector": "always",
            "#note-naming-selector": "solfege",
        });
        // Resized after saving because the settings button is behind the
        // hamburger menu at this width.
        await page.setViewportSize({ width: 390, height: 844 });
        // The last level shows every chord, in the narrowest flags.
        await page.locator("#chord-selector").selectOption("skyblue");
        await expect(page.locator("#flag-holder")).toHaveClass(/many/);

        async function widest_overflow(container) {
            return shown_note_names(page.locator(container)).evaluateAll((names) =>
                Math.max(...names.map((name) =>
                    name.getBoundingClientRect().width -
                    name.closest(".note-wrapper").getBoundingClientRect().width)));
        }
        await expect(shown_note_names(page.locator("#flag-holder"))).toHaveCount(42);
        expect(await widest_overflow("#flag-holder")).toBeLessThanOrEqual(0);

        // The single note trainer draws the same names larger.
        await page.evaluate(() => {
            _CORRECT_COLOR = "lightgreen";
            populate_single_note_trainer();
        });
        await expect(shown_note_names(page.locator("#single-note-selector-container")))
            .toHaveText(["Mi", "Sol♯", "Si"]);
        expect(await widest_overflow("#single-note-selector-container"))
            .toBeLessThanOrEqual(0);

        // The level selector stays on screen with the longer level names.
        const selector_box = await page.locator("#chord-selector").boundingBox();
        const instrument_box = await page.locator("#instrument-selector").boundingBox();
        expect(selector_box.x).toBeGreaterThanOrEqual(0);
        expect(instrument_box.x + instrument_box.width).toBeLessThanOrEqual(390);
    });
});

test.describe("App settings", () => {
    test("What's New notifications are enabled by default and can be disabled", async ({ page }) => {
        await goto_app(page);

        const trigger_container = page.locator("#i-infobox-trigger-container");
        const trigger = page.locator("#i-infobox-trigger");
        const notification_setting = page.getByLabel("Disable What's New notifications:");
        await expect(trigger_container).toHaveClass(/has-updates/);
        await expect_red_dot(trigger);

        await page.locator("#profile-settings-trigger").click();
        await expect(notification_setting).not.toBeChecked();
        await notification_setting.check();
        await page.locator("#submit-changes-button").click();

        await expect(trigger_container).not.toHaveClass(/has-updates/);
        await expect_no_red_dot(trigger);
        await expect.poll(() => page.evaluate(() =>
            JSON.parse(localStorage.getItem("cim_state")).suppress_changelog_notifications))
            .toBe(true);

        await page.reload();
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
        await expect(trigger_container).not.toHaveClass(/has-updates/);
        await expect_no_red_dot(trigger);
        await page.locator("#profile-settings-trigger").click();
        await expect(notification_setting).toBeChecked();

        await notification_setting.uncheck();
        await page.locator("#submit-changes-button").click();
        await expect(trigger_container).toHaveClass(/has-updates/);
        await expect_red_dot(trigger);
    });
});
