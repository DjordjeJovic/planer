// Next.js turns this file into /manifest.webmanifest and links it in every page by itself.
export default function manifest() {
    return {
        name: "Planner",
        short_name: "Planner",
        description: "Your weekly schedule and planner",
        start_url: "/planer",   // where the app opens (your planner page)
        scope: "/",
        display: "standalone",  // no browser bar: looks like an app
        background_color: "#07080d",
        theme_color: "#07080d",
        icons: [
            { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
            { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
    };
}
