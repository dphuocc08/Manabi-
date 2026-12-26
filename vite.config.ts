import { defineConfig, type Plugin } from "vite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { resolveBasePath } from "./src/base-path";

function copyDirRecursive(src: string, dest: string) {
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyDirRecursive(srcPath, destPath);
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

function buildServiceWorkerSource(cacheName: string, appShellAssets: string[]): string {
    const coreAssetsJson = JSON.stringify(appShellAssets, null, 4);
    return `const CACHE_PREFIX = "mimi-jlpt-";
const CACHE_NAME = ${JSON.stringify(cacheName)};
const DATA_CACHE_NAME = "mimi-jlpt-data-v1";

const CORE_ASSETS = ${coreAssetsJson};

function isAuthOrSensitiveRequest(req, url) {
    if (req.method !== "GET") return true;
    if (req.headers.has("authorization") || req.headers.has("apikey")) return true;
    if (url.hostname.endsWith(".supabase.co") || url.hostname.includes("supabase")) return true;
    if (
        url.pathname.includes("/auth/") ||
        url.pathname.includes("/rest/v1/") ||
        url.pathname.includes("/rpc/") ||
        url.pathname.includes("/functions/v1/")
    ) {
        return true;
    }
    if (
        url.searchParams.has("code") ||
        url.searchParams.has("access_token") ||
        url.searchParams.has("refresh_token") ||
        url.searchParams.has("token_hash") ||
        url.searchParams.has("error_description")
    ) {
        return true;
    }
    return false;
}

async function cacheAllVocabData(cache, dataCache) {
    try {
        const res = await fetch("./data/manifest.json");
        if (!res.ok) return;
        await putCleanResponse(cache, "./data/manifest.json", res.clone());
        await putCleanResponse(dataCache, "./data/manifest.json", res.clone());
        const levels = await res.json();
        if (!Array.isArray(levels)) return;

        const unitFiles = [];
        for (const lvl of levels) {
            if (Array.isArray(lvl.units)) {
                for (const u of lvl.units) {
                    if (u && u.file) {
                        unitFiles.push("./" + String(u.file).replace(/^\\.?\\//, ""));
                    }
                }
            }
        }

        const batchSize = 8;
        for (let i = 0; i < unitFiles.length; i += batchSize) {
            const slice = unitFiles.slice(i, i + batchSize);
            await Promise.allSettled(
                slice.map(async (url) => {
                    const r = await fetch(url);
                    if (r.ok) {
                        await putCleanResponse(cache, url, r.clone());
                        await putCleanResponse(dataCache, url, r);
                    }
                })
            );
        }
    } catch (_err) {
        // Ignore offline errors during background pre-cache
    }
}

async function putCleanResponse(cache, key, res) {
    if (!res || (!res.ok && res.type !== "opaque")) return;
    if (res.redirected) {
        const body = await res.blob();
        const clean = new Response(body, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers
        });
        await cache.put(key, clean);
        return;
    }
    await cache.put(key, res);
}

self.addEventListener("install", (event) => {
    event.waitUntil(
        (async () => {
            const [cache, dataCache] = await Promise.all([
                caches.open(CACHE_NAME),
                caches.open(DATA_CACHE_NAME)
            ]);
            await Promise.allSettled(
                CORE_ASSETS.map(async (url) => {
                    try {
                        const res = await fetch(url);
                        if (res.ok) {
                            await putCleanResponse(cache, url, res.clone());
                            if (url.startsWith("./data/")) {
                                await putCleanResponse(dataCache, url, res);
                            }
                        }
                    } catch (_err) {}
                })
            );
            await cacheAllVocabData(cache, dataCache);
            await self.skipWaiting();
        })()
    );
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        (async () => {
            const keys = await caches.keys();
            await Promise.all(
                keys
                    .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME && k !== DATA_CACHE_NAME)
                    .map((k) => caches.delete(k))
            );
            await self.clients.claim();
        })()
    );
});

self.addEventListener("fetch", (event) => {
    const req = event.request;
    const url = new URL(req.url);

    // Never cache authenticated requests, OAuth callbacks, or Supabase API calls
    if (isAuthOrSensitiveRequest(req, url)) return;

    const isSameOrigin = url.origin === self.location.origin;
    const isAllowedFontCdn =
        url.hostname === "fonts.googleapis.com" ||
        url.hostname === "fonts.gstatic.com";

    if (!isSameOrigin && !isAllowedFontCdn) return;

    const isNavigationOrHtml =
        isSameOrigin &&
        (req.mode === "navigate" ||
            url.pathname.endsWith("/") ||
            url.pathname.endsWith(".html") ||
            url.pathname.endsWith(".webmanifest"));

    if (isNavigationOrHtml) {
        event.respondWith(
            (async () => {
                const cache = await caches.open(CACHE_NAME);
                try {
                    const fresh = await fetch(req, { cache: "no-cache" });
                    if (fresh && fresh.ok && !url.searchParams.has("code")) {
                        await putCleanResponse(cache, req, fresh.clone());
                    }
                    return fresh;
                } catch (_err) {
                    const cached = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
                    if (cached) return cached;
                    if (req.mode === "navigate") {
                        const fallback =
                            (await cache.match("./index.html", { ignoreVary: true })) ||
                            (await cache.match("./", { ignoreVary: true }));
                        if (fallback) return fallback;
                    }
                    return new Response("Offline", { status: 503, statusText: "Offline" });
                }
            })()
        );
        return;
    }

    // Stale-while-revalidate for hashed JS/CSS bundles, public JSON learning data, icons, images, and fonts
    event.respondWith(
        (async () => {
            const isStudyData = isSameOrigin && url.pathname.includes("/data/") && url.pathname.endsWith(".json");
            const cache = await caches.open(CACHE_NAME);
            const dataCache = isStudyData ? await caches.open(DATA_CACHE_NAME) : null;
            const matchOpts = isSameOrigin ? { ignoreSearch: true, ignoreVary: true } : undefined;
            const cached =
                (await cache.match(req, matchOpts)) ||
                (isSameOrigin ? await cache.match(url.origin + url.pathname, matchOpts) : undefined) ||
                (dataCache ? await dataCache.match(req, matchOpts) : undefined) ||
                (dataCache && isSameOrigin ? await dataCache.match(url.origin + url.pathname, matchOpts) : undefined);

            const networkPromise = fetch(req)
                .then(async (res) => {
                    if (res && (res.ok || res.type === "opaque")) {
                        await putCleanResponse(cache, req, res.clone());
                        if (dataCache) {
                            await putCleanResponse(dataCache, req, res.clone());
                        }
                    }
                    return res;
                })
                .catch(() => null);

            if (cached) {
                event.waitUntil(networkPromise);
                return cached;
            }

            const networkRes = await networkPromise;
            if (networkRes) return networkRes;

            return new Response("Offline", { status: 503, statusText: "Offline" });
        })()
    );
});
`;
}

function mimiPwaAndStaticPlugin(): Plugin {
    let outDir = "dist";
    let rootDir = process.cwd();

    return {
        name: "mimi-pwa-and-static",
        configResolved(config) {
            rootDir = config.root;
            outDir = path.resolve(config.root, config.build.outDir);
        },
        closeBundle() {
            // Copy static learning assets (data/, icons/, images/) into dist/
            for (const folder of ["data", "icons", "images"]) {
                copyDirRecursive(path.join(rootDir, folder), path.join(outDir, folder));
            }

            // Discover all emitted JS/CSS bundle files in dist/assets/
            const assetsDir = path.join(outDir, "assets");
            const emittedAssets: string[] = [];
            if (fs.existsSync(assetsDir)) {
                for (const file of fs.readdirSync(assetsDir).sort()) {
                    if (/\.(js|css|woff2?|svg|png|jpg|webp)$/i.test(file)) {
                        emittedAssets.push(`./assets/${file}`);
                    }
                }
            }

            const coreAssets = [
                "./",
                "./index.html",
                "./manifest.webmanifest",
                ...emittedAssets,
                "./images/fuji-cover.jpg",
                "./icons/icon.svg",
                "./icons/icon-192.png",
                "./icons/icon-512.png",
                "./data/manifest.json",
                "./data/n5/grammar.json",
                "./data/n4/grammar.json",
                "./data/n3/grammar.json"
            ];

            const hash = crypto
                .createHash("sha256")
                .update(JSON.stringify(coreAssets))
                .digest("hex")
                .slice(0, 10);
            const cacheName = `mimi-jlpt-build-${hash}`;

            const swSource = buildServiceWorkerSource(cacheName, coreAssets);
            fs.writeFileSync(path.join(outDir, "sw.js"), swSource, "utf8");
            fs.writeFileSync(path.join(outDir, ".nojekyll"), "", "utf8");
        }
    };
}

export default defineConfig(({ command, mode, isPreview }) => {
    const base = resolveBasePath({
        envBase: process.env.VITE_BASE_PATH,
        githubRepository: process.env.GITHUB_REPOSITORY,
        command,
        mode,
        isPreview
    });

    return {
        base,
        publicDir: "public",
        plugins: [mimiPwaAndStaticPlugin()],
        build: {
            outDir: "dist",
            emptyOutDir: true,
            sourcemap: false,
            target: "es2020"
        }
    };
});
