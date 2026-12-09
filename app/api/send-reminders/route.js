import * as webpush from "web-push";
import { createClient } from "@supabase/supabase-js";
import { dueReminders, describe } from "@/lib/reminders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Called every minute by Supabase (pg_cron). Finds reminders that are due and sends them.
async function run(request) {
    const secret = process.env.CRON_SECRET;

    if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
        return Response.json({ error: "Not allowed" }, { status: 401 });
    }

    webpush.setVapidDetails(
        process.env.VAPID_SUBJECT || "mailto:admin@example.com",
        process.env.VAPID_PUBLIC_KEY,
        process.env.VAPID_PRIVATE_KEY
    );

    // the service role key skips row security: it must exist ONLY on the server
    const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.SUPABASE_SERVICE_ROLE_KEY,
        { auth: { persistSession: false } }
    );

    const now = Date.now();

    const { data: subscriptions, error: subError } = await supabase
        .from("push_subscriptions")
        .select("*");

    if (subError) {
        return Response.json({ error: subError.message }, { status: 500 });
    }

    if (!subscriptions || subscriptions.length === 0) {
        return Response.json({ sent: 0 });
    }

    const userIds = [...new Set(subscriptions.map((sub) => sub.user_id))];

    const [tasksResult, eventsResult] = await Promise.all([
        supabase.from("tasks").select("*").eq("notify", true).in("user_id", userIds),
        supabase.from("events").select("*").eq("notify", true).in("user_id", userIds),
    ]);

    if (tasksResult.error || eventsResult.error) {
        return Response.json(
            { error: (tasksResult.error || eventsResult.error).message },
            { status: 500 }
        );
    }

    const itemsByUser = {};

    [
        ...tasksResult.data.map((row) => ({ ...row, type: "task" })),
        ...eventsResult.data.map((row) => ({ ...row, type: "event" })),
    ].forEach((row) => {
        (itemsByUser[row.user_id] = itemsByUser[row.user_id] || []).push(row);
    });

    let sent = 0;
    const handled = new Set(); // a reminder is claimed once, then sent to all of the user's devices

    for (const sub of subscriptions) {
        const items = itemsByUser[sub.user_id] || [];
        const due = dueReminders({ items, timeZone: sub.timezone || "UTC", now });

        for (const reminder of due) {
            const claimId = `${reminder.item.id}|${reminder.key}`;
            let mayStart = handled.has(claimId);

            if (!mayStart) {
                // "claim" the reminder in the log: only the first claim inserts a row,
                // so two overlapping runs can never send it twice
                const { data: claimed } = await supabase
                    .from("reminder_log")
                    .upsert(
                        {
                            user_id: sub.user_id,
                            item_type: reminder.item.type,
                            item_id: reminder.item.id,
                            occurrence: reminder.key,
                        },
                        { onConflict: "item_id,occurrence", ignoreDuplicates: true }
                    )
                    .select();

                if (!claimed || claimed.length === 0) {
                    continue;
                }

                handled.add(claimId);
                mayStart = true;
            }

            const message = describe(reminder.item, reminder.start, now, sub.timezone || "UTC");

            try {
                await webpush.sendNotification(
                    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                    JSON.stringify({
                        ...message,
                        url: "/planer",
                        tag: claimId,
                    })
                );
                sent += 1;
            } catch (error) {
                // the phone removed the subscription (app deleted, permission revoked)
                if (error.statusCode === 404 || error.statusCode === 410) {
                    await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
                } else {
                    console.error("Push error:", error.statusCode, error.body);
                }
            }
        }
    }

    // keep the log small
    await supabase
        .from("reminder_log")
        .delete()
        .lt("sent_at", new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString());

    return Response.json({ sent });
}

export async function POST(request) {
    return run(request);
}

export async function GET(request) {
    return run(request);
}
