"use client";

import { useEffect } from "react";

// Registers the service worker (public/sw.js). Production only: in "npm run dev"
// the code changes all the time and a cache would show you old versions.
export default function PwaRegister() {
    useEffect(() => {
        if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) {
            return;
        }

        navigator.serviceWorker.register("/sw.js").catch(() => {
            // the app works fine without it
        });
    }, []);

    return null;
}
