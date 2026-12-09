// Hands the PUBLIC push key to the browser. (It is public by design - the phone needs it
// to subscribe. It lives here instead of in a NEXT_PUBLIC_ variable.)
export const dynamic = "force-dynamic";

export async function GET() {
    return Response.json({ key: process.env.VAPID_PUBLIC_KEY || "" });
}
