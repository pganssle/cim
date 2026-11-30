// A static server for the built site whose contents can be changed while a
// test runs, to stand in for a new deploy. The shared Playwright web server
// can't do this (every test sees the same _site/), and intercepting requests
// with page.route() doesn't cover the requests a service worker makes for
// itself in Firefox.
//
// Responses carry the same Cache-Control header as GitHub Pages, so a worker
// that lets the HTTP cache satisfy its precaching picks up stale files here
// the same way it would in production.
import * as fs from "node:fs/promises";
import * as http from "node:http";
import * as path from "node:path";

const SITE_ROOT = path.resolve(import.meta.dirname, "../../_site");

const CONTENT_TYPES = {
    ".css": "text/css",
    ".html": "text/html",
    ".js": "text/javascript",
    ".json": "application/json",
    ".mp3": "audio/mpeg",
    ".png": "image/png",
    ".woff2": "font/woff2",
};

export async function read_site_file(site_path) {
    return fs.readFile(path.join(SITE_ROOT, site_path));
}

// Returns {url, requests, deploy(overrides), close()}. `requests` lists the
// path of every request received so far; `deploy` replaces the contents of
// the given site paths from then on.
export async function start_deploy_server() {
    const overrides = new Map();
    const requests = [];

    const server = http.createServer(async (request, response) => {
        const url_path = decodeURIComponent(new URL(request.url, "http://x").pathname);
        const site_path = url_path.endsWith("/") ? url_path + "index.html" : url_path;
        requests.push(site_path);

        try {
            const file_path = path.join(SITE_ROOT, site_path);
            if (!file_path.startsWith(SITE_ROOT + path.sep)) {
                throw new Error("Outside the site root");
            }
            const body = overrides.has(site_path) ?
                overrides.get(site_path) : await fs.readFile(file_path);
            response.writeHead(200, {
                "Content-Type": CONTENT_TYPES[path.extname(site_path)] ||
                    "application/octet-stream",
                "Cache-Control": "max-age=600",
            });
            response.end(body);
        } catch (error) {
            response.writeHead(404);
            response.end();
        }
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

    return {
        url: `http://127.0.0.1:${server.address().port}/`,
        requests: requests,
        deploy: (new_files) => {
            for (const [site_path, body] of Object.entries(new_files)) {
                overrides.set(site_path, body);
            }
        },
        close: () => new Promise((resolve) => {
            server.closeAllConnections();
            server.close(resolve);
        }),
    };
}
