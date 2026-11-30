---
---
const UNSORTED_AUDIO_FILES = [
{%- for file in site.static_files -%}
    {%- if file.extname == ".mp3" and file.path contains "/static_files/chords" -%}
        "{{ file.name }}",
    {%- endif -%}
{%- endfor -%}
];
const INSTRUMENT_INFO = {
{%- for instrument in site.data.instruments -%}
    {%- assign base_url = 'static_files/samples/' | append: instrument.name -%}
    {%- assign instrument_files = site.static_files |
                where_exp: "file",
                           "file.extname == '.mp3' and file.path contains base_url" -%}
    "{{instrument.name}}": {
        "display_name": "{{instrument.display}}",
        "base_url": "{{base_url}}/",
        {%- if instrument.legacy -%}
        "legacy": true,
        "fallback": "{{ instrument.fallback }}",
        {%- else -%}
        "legacy": false,
        "sample_files": {
            {%- for file in instrument_files -%}
                "{{ file.name | split: 'v' | first }}" : "{{ file.name | replace: '#', '%23' }}",
            {%- endfor -%}
            },
        {%- endif -%}
    },
{%- endfor -%}
};

const SHELL_FILES = [
{%- for url in site.data.app_shell -%}
    "{{ url }}",
{%- endfor -%}
];

// The shell (markup, scripts, styles) is small and changes with most deploys;
// the audio is large and a given file name always has the same contents. They
// are cached separately so that a new shell never costs a second download of
// the audio.
//
// The shell cache is named after a digest of the built shell files, filled in
// by _plugins/app_shell_version.rb. Each version is fetched in full into its
// own cache before the worker using it takes over, so no cache ever holds
// files from two deploys or part of one.
const SHELL_CACHE = "cim-shell-@@APP_SHELL_VERSION@@";
// Bump if an audio file's contents change without its name changing. Files
// that are no longer listed also stay in the cache until then.
const AUDIO_CACHE = "cim-audio-v1";
// The single cache used before the shell/audio split.
const LEGACY_CACHE = "cim-cache-v0";

function get_audio_files() {
    function get_instrument_files(instrument) {
        if (instrument.legacy) {
            return [];
        } else {
            return Object.values(instrument.sample_files).map(
                (filename) => (instrument.base_url + filename));
        }
    }

    const instrument_files = Object.values(INSTRUMENT_INFO).flatMap(get_instrument_files);
    const chord_files = UNSORTED_AUDIO_FILES.map((file) => "static_files/chords/" + file);

    return instrument_files.concat(chord_files).map(
        (url) => new URL(url, self.location).href);
}

async function precache_shell() {
    const cache = await caches.open(SHELL_CACHE);
    // "reload" bypasses the HTTP cache, which could otherwise hand back the
    // previous deploy's files for as long as the server's max-age allows.
    await cache.addAll(
        SHELL_FILES.map((url) => new Request(url, {cache: "reload"})));
}

async function precache_audio() {
    const cache = await caches.open(AUDIO_CACHE);
    const cached = new Set((await cache.keys()).map((request) => request.url));
    const legacy = (await caches.has(LEGACY_CACHE)) ?
        await caches.open(LEGACY_CACHE) : null;

    // Files are stored one at a time rather than with addAll() so that an
    // interrupted install resumes instead of starting over.
    async function add_file(url) {
        let response = legacy ? await legacy.match(url) : undefined;
        if (response === undefined || !response.ok) {
            response = await fetch(url);
        }
        if (!response.ok) {
            throw new Error(`Could not fetch ${url}: ${response.status}`);
        }
        await cache.put(url, response);
    }

    await Promise.all(
        get_audio_files().filter((url) => !cached.has(url)).map(add_file));
}

async function delete_stale_caches() {
    const current = [SHELL_CACHE, AUDIO_CACHE];
    const names = await caches.keys();
    await Promise.all(
        names.filter((name) => name.startsWith("cim-") && !current.includes(name))
             .map((name) => caches.delete(name)));
}

async function match_cached(request) {
    // The site root is index.html under another name.
    const key = (request.url === self.registration.scope) ? "index.html" : request;
    for (const name of [SHELL_CACHE, AUDIO_CACHE]) {
        const cache = await caches.open(name);
        const response = await cache.match(key);
        if (response !== undefined) {
            return response;
        }
    }

    return undefined;
}

async function respond(request) {
    const cached = await match_cached(request);
    if (cached !== undefined) {
        return cached;
    }

    // Anything not precached is kept once fetched. Outside of the audio
    // directory it goes in the shell cache, so that it lives no longer than
    // the shell version it was fetched for.
    const response = await fetch(request);
    // Not response.ok: a 206 answer to a range request can't be stored.
    if (response.status === 200) {
        const is_audio = request.url.startsWith(
            new URL("static_files/", self.location).href);
        const cache = await caches.open(is_audio ? AUDIO_CACHE : SHELL_CACHE);
        console.log(`[Service Worker] Caching new resource: ${request.url}`);
        cache.put(request, response.clone());
    }
    return response;
}

self.addEventListener("install", (e) => {
    e.waitUntil(
        (async () => {
            console.log(`[Service Worker] Caching app shell ${SHELL_CACHE} and audio`);
            await Promise.all([precache_shell(), precache_audio()]);
            // Without this the new worker waits until every tab running the
            // old one is closed; reloading a tab is not enough. Pages that
            // are already open keep the shell they loaded, and need nothing
            // further from the worker but audio.
            await self.skipWaiting();
        })(),
    );
});

self.addEventListener("activate", (e) => {
    e.waitUntil(
        (async () => {
            await delete_stale_caches();
            console.log("[Service Worker] Claiming control");
            await self.clients.claim();
        })(),
    );
});

self.addEventListener("fetch", (e) => {
    if (e.request.method !== "GET" ||
        !e.request.url.startsWith(self.registration.scope)) {
        return;
    }

    e.respondWith(respond(e.request));
});
