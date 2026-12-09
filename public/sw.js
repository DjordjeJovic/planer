// Planner service worker. Deliberately small and careful:
// - it NEVER stores your data (Supabase calls are not touched at all)
// - it only keeps the app's own files and an offline page
const VERSION = "planner-v2";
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

// ---- push notifications ----
self.addEventListener("push", (event) => {
    let data = {};

    try {
        data = event.data ? event.data.json() : {};
    } catch (error) {
        data = { title: "Planner", body: event.data ? event.data.text() : "" };
    }

    event.waitUntil(
        self.registration.showNotification(data.title || "Planner", {
            body: data.body || "",
            icon: "/icon-192.png",
            badge: "/icon-192.png",
            tag: data.tag,
            data: { url: data.url || "/planer" },
        })
    );
});

// tapping the notification opens (or focuses) the planner
self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const target = (event.notification.data && event.notification.data.url) || "/planer";

    event.waitUntil(
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
            for (const client of windows) {
                if ("focus" in client) {
                    return client.focus();
                }
            }

            return self.clients.openWindow(target);
        })
    );
});
