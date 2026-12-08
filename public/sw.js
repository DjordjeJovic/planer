// Planner service worker. Deliberately small and careful:
// - it NEVER stores your data (Supabase calls are not touched at all)
// - it only keeps the app's own files and an offline page
const VERSION = "planner-v1";
const OFFLINE_URL = "/offline.html";
const PRECACHE = [OFFLINE_URL, "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
    event.waitUntil(
        caches
            .open(VERSION)
            .then((cache) => cache.addAll(PRECACHE))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key)))
            )
            .then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", (event) => {
    const request = event.request;
    const url = new URL(request.url);

    // only GET requests to our own site; everything else (Supabase, login calls) goes straight through
    if (request.method !== "GET" || url.origin !== self.location.origin) {
        return;
    }

    // opening a page: always try the network (so you get the newest version),
    // and show the offline page only when there is no connection
    if (request.mode === "navigate") {
        event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
        return;
    }

    // Next.js build files have a hash in their name and never change: keep them for fast starts
    if (url.pathname.startsWith("/_next/static/")) {
        event.respondWith(
            caches.match(request).then(
                (cached) =>
                    cached ||
                    fetch(request).then((response) => {
                        const copy = response.clone();
                        caches.open(VERSION).then((cache) => cache.put(request, copy));
                        return response;
                    })
            )
        );
    }
});
