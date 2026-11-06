// The server of the Chromium run: the repository's files under the page policy the SDK documents
// (script-src 'self' 'wasm-unsafe-eval'), and the chain's services behind the page's own origin.
//
// The node API and the indexer set no CORS headers (the specification names none), so a page cannot
// fetch them from another origin. The page asks its own origin instead, and this server forwards:
//
//   /relay/...     to the relay's URL (which includes its API base path)
//   /indexer/...   to the indexer's URL
//   /endpoint/...  to the app-wiring endpoint, with its bearer token added here (the page never sees it)
//
// Event streams are piped as they arrive. Paths under /sandboxed/ are served with a policy that
// allows no network access at all, as a Manifest V3 sandbox page has (the signing worker).

import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { extname, join, normalize, resolve, sep } from "node:path";

import { PAGE_CSP, SANDBOX_CSP } from "../browser/static-server.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".css": "text/css",
};

/** The only parts of the repository the run serves: the build, the run's own files and the fixtures it reads. */
export const SERVED_PREFIXES = ["/dist/", "/test/e2e/", "/test/vectors/id/", "/test/fixtures/v2/"];

const FORWARDED_HEADERS = ["content-type", "accept", "last-event-id", "accept-encoding"];

function forward(request, response, target, token) {
  const url = new URL(target);
  const client = url.protocol === "https:" ? https : http;
  const headers = {};
  for (const name of FORWARDED_HEADERS) {
    if (request.headers[name] !== undefined) {
      headers[name] = request.headers[name];
    }
  }
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  const upstream = client.request(url, { method: request.method, headers }, (answer) => {
    const out = { ...answer.headers };
    delete out["content-security-policy"];
    response.writeHead(answer.statusCode ?? 502, out);
    answer.pipe(response);
    response.on("close", () => answer.destroy());
  });
  upstream.on("error", (error) => {
    if (!response.headersSent) {
      response.writeHead(502, { "Content-Type": "text/plain" });
    }
    response.end(`the service could not be reached: ${error.message}`);
  });
  request.pipe(upstream);
  response.on("close", () => upstream.destroy());
}

/**
 * Serves `directory`; `services` maps the path prefixes to { url, token }; `config` is served as
 * /config.json. Resolves to { url, close }.
 */
export function serveE2e(directory, { services = {}, config = {} } = {}) {
  const base = resolve(directory);
  const server = http.createServer((request, response) => {
    const raw = new URL(request.url ?? "/", "http://localhost");
    let path = decodeURIComponent(raw.pathname);
    for (const [prefix, service] of Object.entries(services)) {
      if (path === `/${prefix}` || path.startsWith(`/${prefix}/`)) {
        forward(request, response, `${service.url}${path.slice(prefix.length + 1)}${raw.search}`, service.token);
        return;
      }
    }
    if (path === "/favicon.ico") {
      // The browser asks for it; an empty answer keeps a 404 out of the page's console.
      response.writeHead(204).end();
      return;
    }
    if (path === "/config.json") {
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(config));
      return;
    }
    let policy = PAGE_CSP.replace("; object-src", "; connect-src 'self'; object-src");
    if (path.startsWith("/sandboxed/")) {
      path = path.slice("/sandboxed".length);
      policy = SANDBOX_CSP;
    }
    // Nothing outside the parts the run needs (an environment file with a token sits under /build/), no
    // dot file, and nothing outside the directory (a sibling whose name starts with the same text).
    const allowed = SERVED_PREFIXES.some((prefix) => path.startsWith(prefix)) && !path.split("/").some((part) => part.startsWith("."));
    const file = normalize(join(base, path));
    if (!allowed || !(file === base || file.startsWith(base + sep)) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
      "Content-Security-Policy": policy,
      "Cache-Control": "no-store",
    });
    createReadStream(file).pipe(response);
  });
  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolvePromise({
        url: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}
