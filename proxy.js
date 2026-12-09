import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request) {
    return await updateSession(request);
}

export const config = {
    matcher: [
        "/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|offline.html|api/send-reminders|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
    ],
};