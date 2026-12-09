// Pure helpers for the reminder sender (no database, no network - easy to test).

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function partsInZone(timestamp, timeZone) {
    const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
    });
    const out = {};

    formatter.formatToParts(new Date(timestamp)).forEach((part) => {
        out[part.type] = Number(part.value);
    });

    return out;
}

// "2026-12-08" - the calendar date at that moment in that time zone
export function dateKeyInZone(timestamp, timeZone) {
    const p = partsInZone(timestamp, timeZone);
    return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

// how far the zone is ahead of UTC at that moment, in ms
function offsetAt(timestamp, timeZone) {
    const p = partsInZone(timestamp, timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);

    return asUtc - Math.floor(timestamp / 1000) * 1000;
}

// 14:00 on 2026-12-08 on the wall clock in Europe/Belgrade -> the real moment (ms since 1970)
export function zonedToUtc(dateKey, time, timeZone) {
    const [year, month, day] = dateKey.split("-").map(Number);
    const [hour, minute] = time.split(":").map(Number);
    const guess = Date.UTC(year, month - 1, day, hour, minute);
    let result = guess - offsetAt(guess, timeZone);

    // around a clock change the first guess can be an hour off: correct once
    result = guess - offsetAt(result, timeZone);

    return result;
}

// Monday = 0 ... Sunday = 6
export function weekdayIndex(dateKey) {
    return (new Date(`${dateKey}T00:00:00Z`).getUTCDay() + 6) % 7;
}

function addDaysKey(dateKey, amount) {
    const date = new Date(`${dateKey}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + amount);
    return date.toISOString().slice(0, 10);
}

// the real dates this item happens on (inside the given list of candidate dates)
function occursOn(item, type, dateKey) {
    const index = DAYS.indexOf(item.day);

    if (index < 0) {
        return false;
    }

    if (type === "task") {
        // repeats every week from its start week onward
        return weekdayIndex(dateKey) === index && dateKey >= item.week_start;
    }

    // an event belongs to one week only
    return dateKey === addDaysKey(item.week_start, index);
}

// Which reminders should go out right now?
// items: [{ type, id, name, day, week_start, start_time, notify_minutes }]
// now: ms. windowMs: how late a reminder may still be sent (the job runs every minute,
// the window covers a missed minute or two).
export function dueReminders({ items, timeZone, now, windowMs = 5 * 60 * 1000 }) {
    const due = [];
    const today = dateKeyInZone(now, timeZone);

    // today, tomorrow and the day after cover every "1 day before" reminder
    const candidates = [0, 1, 2].map((offset) => addDaysKey(today, offset));

    items.forEach((item) => {
        candidates.forEach((dateKey) => {
            if (!occursOn(item, item.type, dateKey)) {
                return;
            }

            const start = zonedToUtc(dateKey, item.start_time.slice(0, 5), timeZone);
            const trigger = start - (item.notify_minutes || 0) * 60 * 1000;

            if (now >= trigger && now < trigger + windowMs && now < start + windowMs) {
                due.push({ item, start, key: new Date(start).toISOString() });
            }
        });
    });

    return due;
}

export function describe(item, startMs, now, timeZone) {
    const minutesLeft = Math.round((startMs - now) / 60000);
    const clock = item.start_time.slice(0, 5);
    let when;

    if (minutesLeft <= 0) {
        when = "Starting now";
    } else if (minutesLeft < 60) {
        when = `Starts in ${minutesLeft} min`;
    } else if (minutesLeft < 1440) {
        const hours = Math.round(minutesLeft / 60);
        when = `Starts in ${hours} h`;
    } else {
        when = "Starts tomorrow";
    }

    return { title: item.name, body: `${when} · ${clock}` };
}
