import { test, expect, goto_app, audio_starts, max_rms } from "./fixtures/audio.js";
import { read_site_file, start_deploy_server } from "./fixtures/deploy_server.js";

const AUDIO_CACHE = "cim-audio-v1";
const SHELL_CACHE_PATTERN = /^cim-shell-[0-9a-f]{16}$/;

function cached_paths(page, cache_name) {
    return page.evaluate(async (name) => {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        return keys.map((request) => new URL(request.url).pathname).sort();
    }, cache_name);
}

// Resolves once the worker has finished activating (which is when it deletes
// stale caches) and controls the page.
async function worker_in_control(page) {
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        if (navigator.serviceWorker.controller === null) {
            await new Promise((resolve) => navigator.serviceWorker.addEventListener(
                "controllerchange", resolve, { once: true }));
        }
    });
}

async function goto_deployed_app(page, server) {
    await page.goto(server.url);
    await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
}

test("the service worker installs and precaches the app shell and audio", async ({ page }) => {
    await goto_app(page);

    // The install fails as a whole if any precache-listed asset is missing,
    // so getting here already verifies that the precache lists are valid.
    await worker_in_control(page);

    const cache_names = await page.evaluate(() => caches.keys());
    expect(cache_names).toHaveLength(2);
    expect(cache_names).toContain(AUDIO_CACHE);
    const shell_cache = cache_names.find((name) => name !== AUDIO_CACHE);
    expect(shell_cache).toMatch(SHELL_CACHE_PATTERN);

    const shell_paths = await cached_paths(page, shell_cache);
    expect(shell_paths).toContain("/index.html");
    expect(shell_paths).toContain("/js/cim.js");
    expect(shell_paths).toContain("/js/vendor/Tone.js");
    expect(shell_paths).toContain("/assets/css/style.css");

    const audio_paths = await cached_paths(page, AUDIO_CACHE);
    expect(audio_paths.some((path) => path.startsWith("/static_files/chords/"))).toBe(true);
    expect(audio_paths.some((path) => path.startsWith("/static_files/samples/"))).toBe(true);
    expect(audio_paths.every((path) => path.startsWith("/static_files/"))).toBe(true);

    // Anything the app requests that isn't precached gets added to the shell
    // cache when it is first fetched under the worker's control. Nothing
    // should be: a file missing from _data/app_shell.yml isn't part of the
    // digest the cache is named after, so changing it would not reach
    // returning visitors.
    await page.reload();
    await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
    await page.locator("#info-button, .infobox-trigger").first().click();
    expect(await cached_paths(page, shell_cache)).toEqual(shell_paths);
});

test("the app works offline after the first visit", async ({ page, context }) => {
    await goto_app(page);
    await worker_in_control(page);

    // Note: setOffline() applies to page-initiated requests; requests made
    // from inside the service worker may not be affected in all Playwright
    // versions, which would make this test pass vacuously. The cache-first
    // handler means cached assets never hit the network at all, so the
    // rendering assertions below are still meaningful.
    await context.setOffline(true);
    await page.reload();

    await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
    await expect(page.locator("#flag-holder .flag-wrapper.visible")).toHaveCount(2);

    await page.locator("#play-button").click();
    await expect.poll(() => audio_starts(page), { timeout: 15000 })
        .toBeGreaterThanOrEqual(3);
    await expect.poll(() => max_rms(page), { timeout: 10000 })
        .toBeGreaterThan(1e-3);
});

test.describe("deploying a new version", () => {
    let server;

    test.beforeEach(async () => {
        server = await start_deploy_server();
    });

    test.afterEach(async () => {
        await server.close();
    });

    // What the build produces when index.html changes: the new page, and a
    // worker whose shell cache has a different name.
    async function deploy_new_shell() {
        const index = (await read_site_file("index.html")).toString();
        const worker = (await read_site_file("sw.js")).toString();
        expect(index).toContain("</body>");
        expect(worker).toMatch(/cim-shell-[0-9a-f]{16}/);

        server.deploy({
            "/index.html": index.replace(
                "</body>", "<div id=\"new-deploy-marker\"></div></body>"),
            "/sw.js": worker.replace(/cim-shell-[0-9a-f]{16}/, "cim-shell-0000000000000000"),
        });
    }

    function audio_requests() {
        return server.requests.filter((path) => path.startsWith("/static_files/"));
    }

    test("a returning visitor gets the new shell on the load after next", async ({ page }) => {
        await goto_deployed_app(page, server);
        await worker_in_control(page);

        const [old_shell_cache] = (await page.evaluate(() => caches.keys()))
            .filter((name) => name !== AUDIO_CACHE);
        const audio_paths = await cached_paths(page, AUDIO_CACHE);
        const audio_requests_before = audio_requests().length;
        await page.evaluate(() => localStorage.setItem("update_test_canary", "kept"));

        await deploy_new_shell();

        // This load is what makes the browser check for a new worker; the
        // page itself still comes from the old cache.
        await page.reload();
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
        await expect(page.locator("#new-deploy-marker")).toHaveCount(0);
        await page.evaluate(() => { window.__still_the_same_page = true; });

        // The new worker takes over in the background and removes the old
        // shell, without reloading the page that is open.
        await expect.poll(() => page.evaluate(() => caches.keys()), { timeout: 30000 })
            .toEqual(expect.not.arrayContaining([old_shell_cache]));
        expect((await page.evaluate(() => caches.keys())).sort())
            .toEqual([AUDIO_CACHE, "cim-shell-0000000000000000"]);
        expect(await page.evaluate(() => window.__still_the_same_page)).toBe(true);
        await expect(page.locator("#new-deploy-marker")).toHaveCount(0);

        await page.reload();
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
        await expect(page.locator("#new-deploy-marker")).toHaveCount(1);

        expect(await cached_paths(page, AUDIO_CACHE)).toEqual(audio_paths);
        expect(audio_requests().length).toEqual(audio_requests_before);
        expect(await page.evaluate(() => localStorage.getItem("update_test_canary")))
            .toEqual("kept");
        expect(await page.evaluate(() => localStorage.getItem("cim_state"))).not.toBeNull();
    });

    test("audio from the pre-split cache is reused, then the cache is removed", async ({ page }) => {
        // A page on the same origin that doesn't register the worker, from
        // which to leave behind what the previous worker would have.
        await page.goto(server.url + "THIRD_PARTY_NOTICES.html");
        const legacy_path = await page.evaluate(async () => {
            const worker_source = await (await fetch("sw.js")).text();
            const chord_file = worker_source.match(/"([^"]+\.mp3)"/)[1];
            const path = "/static_files/chords/" + chord_file;
            const cache = await caches.open("cim-cache-v0");
            await cache.put(path, new Response("from the legacy cache"));
            await cache.put("/index.html", new Response("stale shell"));
            return path;
        });

        await goto_deployed_app(page, server);
        await worker_in_control(page);

        const cache_names = await page.evaluate(() => caches.keys());
        expect(cache_names).not.toContain("cim-cache-v0");
        expect(cache_names).toHaveLength(2);

        const migrated = await page.evaluate(async ([cache_name, path]) => {
            const cache = await caches.open(cache_name);
            return (await cache.match(path)).text();
        }, [AUDIO_CACHE, legacy_path]);
        expect(migrated).toEqual("from the legacy cache");
        expect(server.requests).not.toContain(legacy_path);
        await expect(page.locator("#play-button")).not.toHaveClass(/deactivated/);
    });
});
