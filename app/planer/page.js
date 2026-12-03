"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./planer.css";
import "./planer-mobile.css";
import "./planer-notes.css";
import { createClient } from "@/lib/supabase/client";

const days = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
];

const hours = Array.from({ length: 24 }, (_, index) => index);

// drag & drop
const DRAG_SNAP = 15;      // minutes: the block snaps to 15-minute steps
const LONG_PRESS_MS = 350; // touch screens: hold this long before a drag starts

// customizable layout (desktop only). Shares are percentages and snap to steps of 5.
const LAYOUT_KEY = "planner-layout";
const DEFAULT_LAYOUT = {
    sidebarShare: 30,   // width of the sidebar next to the table (20-45)
    topShare: 55,       // height of the upper sidebar panel (25-75)
    sidebarLeft: false, // sidebar on the left instead of the right
    swapPanels: false,  // edit/upcoming panel above Notes
};

// ---------------- sticky notes ----------------
const STICKY_MAX = 12;          // notes on the page
const STICKY_MAX_CHARS = 120;   // keeps them short, like a real sticky note

const STICKY_COLORS = {
    yellow: "#fff1a8",
    pink: "#ffc4dd",
    green: "#c9f2c7",
    blue: "#c5e3ff",
    orange: "#ffd6a8",
};

// width in px and font size of the handwriting
const STICKY_SIZES = {
    s: { width: 130, font: 15 },
    m: { width: 170, font: 19 },
    l: { width: 220, font: 25 },
};

// shape = drawn inside a 100x100 box that is stretched to the note's size,
// ratio = height / width, inset = where the text may sit (top right bottom left)
const STICKY_SHAPES = {
    square: {
        label: "Square",
        ratio: 1,
        inset: "11% 10%",
        shape: <rect x="1" y="1" width="98" height="98" rx="2" />,
    },
    rounded: {
        label: "Rounded",
        ratio: 1,
        inset: "13% 12%",
        shape: <rect x="1" y="1" width="98" height="98" rx="22" />,
    },
    oval: {
        label: "Oval",
        ratio: 0.72,
        inset: "17% 15%",
        shape: <ellipse cx="50" cy="50" rx="49" ry="49" />,
    },
    circle: {
        label: "Circle",
        ratio: 1,
        inset: "17% 17%",
        shape: <circle cx="50" cy="50" r="49" />,
    },
    heart: {
        label: "Heart",
        ratio: 0.92,
        inset: "20% 19% 30% 19%",
        shape: (
            <path d="M50 92 C 20 68 4 50 4 30 C 4 16 15 6 28 6 C 38 6 46 11 50 19 C 54 11 62 6 72 6 C 85 6 96 16 96 30 C 96 50 80 68 50 92 Z" />
        ),
    },
};

// small preview of a shape, used in the "new sticky note" menu
function StickyShapeIcon({ shapeKey, color }) {
    const definition = STICKY_SHAPES[shapeKey];

    return (
        <svg
            className="sticky-shape-icon"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={{ aspectRatio: `1 / ${definition.ratio}` }}
            aria-hidden="true"
        >
            <g fill={color}>{definition.shape}</g>
        </svg>
    );
}

function mapSticky(row) {
    return {
        id: row.id,
        text: row.text,
        color: row.color,
        shape: row.shape,
        size: row.size,
        x: row.x,
        y: row.y,
        z: row.z,
        tilt: row.tilt,
    };
}

function snapShare(value, min, max) {
    return Math.max(min, Math.min(max, Math.round(value / 5) * 5));
}

// never trust what comes out of localStorage
function sanitizeLayout(saved) {
    const next = { ...DEFAULT_LAYOUT };

    if (saved && typeof saved === "object") {
        if (Number.isFinite(saved.sidebarShare)) {
            next.sidebarShare = snapShare(saved.sidebarShare, 20, 45);
        }
        if (Number.isFinite(saved.topShare)) {
            next.topShare = snapShare(saved.topShare, 25, 75);
        }
        next.sidebarLeft = saved.sidebarLeft === true;
        next.swapPanels = saved.swapPanels === true;
    }

    return next;
}

function formatTime(time) {
    const [hour, minute] = time.split(":").map(Number);
    const suffix = hour >= 12 ? "PM" : "AM";
    const displayHour = hour % 12 || 12;

    return `${displayHour}:${String(minute).padStart(2, "0")} ${suffix}`;
}

// short label for phones: "1 AM", "12 PM"
function formatHour(hour) {
    return `${hour % 12 || 12} ${hour >= 12 ? "PM" : "AM"}`;
}

// first line of a note = title, the rest = preview (like iPhone Notes)
function splitNote(text) {
    const lines = text.split("\n");
    const title = lines[0].trim() || "New note";
    const preview = lines.slice(1).join(" ").trim();

    return { title, preview };
}

function minutes(time) {
    const [hour, minute] = time.split(":").map(Number);
    return hour * 60 + minute;
}
function getMonday(date) {
    const monday = new Date(date);
    const day = monday.getDay();
    const difference = (day + 6) % 7;

    monday.setDate(monday.getDate() - difference);
    monday.setHours(0, 0, 0, 0);

    return monday;
}
function getDayOfWeek(date) {
    const day = date.getDay();
    return (day + 6) % 7;
}
function getDateForDay(startOfWeek, index) {
    const date = new Date(startOfWeek);
    date.setDate(date.getDate() + index);

    return date.toLocaleDateString("sr-RS", {
        day: "2-digit",
        month: "2-digit",
    });
}
function dayLabel(){
        const today = new Date();
        const day = today.getDate();
        const month = today.getMonth() + 1;
        return `${day}.${month}.`;
    }

// "2026-11-24" – the format saved in the week_start column
function toKey(date) {
    return date.toLocaleDateString("en-CA");
}

function addWeeks(date, count) {
    const result = new Date(date);
    result.setDate(result.getDate() + count * 7);
    return result;
}

// the date of a weekday inside the week that starts on `monday`
function dateOfDay(monday, dayName) {
    const date = new Date(monday);
    date.setDate(date.getDate() + days.indexOf(dayName));
    return date;
}

// Date -> "17.12.2026"
function formatDMY(date) {
    return `${String(date.getDate()).padStart(2, "0")}.${String(
        date.getMonth() + 1
    ).padStart(2, "0")}.${date.getFullYear()}`;
}

// typing helper: "17122026" -> "17.12.2026"
function maskDMY(text) {
    const digits = text.replace(/\D/g, "").slice(0, 8);
    return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)]
        .filter(Boolean)
        .join(".");
}

// "17.12.2026" -> "2026-12-17" (empty string if it is not a real date)
function parseDMY(text) {
    const match = text.trim().match(/^(\d{1,2})[.\s/-]+(\d{1,2})[.\s/-]+(\d{4})\.?$/);

    if (!match) {
        return "";
    }

    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    const date = new Date(year, month - 1, day);

    if (
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
    ) {
        return "";
    }

    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export default function PlanerPage() {
    const supabase = createClient();

    // which week is on screen (always a Monday)
    const thisMonday = getMonday(new Date());
    const [viewedMonday, setViewedMonday] = useState(() => getMonday(new Date()));
    const [weekPopupOpen, setWeekPopupOpen] = useState(false); // popup with the week arrows
    const [jumpOpen, setJumpOpen] = useState(false); // plus turned into a date input
    const [jumpDate, setJumpDate] = useState("");
    const weekPickerRef = useRef(null);
    const datePickerRef = useRef(null); // hidden native date input behind the calendar button

    const currentDay = dayLabel();
    const startOfWeek = viewedMonday;
    const weekKey = toKey(viewedMonday);
    const isCurrentWeek = weekKey === toKey(thisMonday);

    const viewedSunday = new Date(viewedMonday);
    viewedSunday.setDate(viewedSunday.getDate() + 6);

    const shortDate = { day: "2-digit", month: "2-digit" };
    const weekLabel = `${viewedMonday.toLocaleDateString("sr-RS", shortDate)} – ${viewedSunday.toLocaleDateString("sr-RS", shortDate)}`;

    const weeksAway = Math.round(
        (viewedMonday - thisMonday) / (7 * 24 * 60 * 60 * 1000)
    );
    const weekHint =
        weeksAway === 0 ? "This week"
        : weeksAway === 1 ? "Next week"
        : weeksAway === -1 ? "Last week"
        : weeksAway > 0 ? `In ${weeksAway} weeks`
        : `${-weeksAway} weeks ago`;

    // year of the viewed week; a week that crosses New Year shows both, e.g. 2026/27
    const startYear = viewedMonday.getFullYear();
    const endYear = viewedSunday.getFullYear();
    const yearLabel =
        startYear === endYear
            ? String(startYear)
            : `${startYear}/${String(endYear).slice(2)}`;

    const [tasks, setTasks] = useState([]);
    const [events, setEvents] = useState([]);

    const [addingType, setAddingType] = useState(null);
    const [selectedCell, setSelectedCell] = useState(null);

    const [taskName, setTaskName] = useState("");
    const [eventName, setEventName] = useState("");
    const [startTime, setStartTime] = useState("");
    const [endTime, setEndTime] = useState("");
    const [notes, setNotes] = useState([]);
    const [editingNoteId, setEditingNoteId] = useState(null);
    const [selectedItem, setSelectedItem] = useState(null);
    const [edit, setEdit] = useState("");
    const [editDescription, setEditDescription] = useState("");
    const [editType, setEditType] = useState("task"); // what the item will be after Save
    const [editDate, setEditDate] = useState("");        // dd.mm.yyyy in the edit panel
    const editDatePickerRef = useRef(null);
    const [forDelete, setForDelete] = useState([]);
    const [deleteSelect, setDeleteSelect] = useState(null);
    const [showTransformButton, setShowTransformButton] = useState(false);
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [resizing, setResizing] = useState(null);
    const [userId, setUserId] = useState(null);
    const [dataLoading, setDataLoading] = useState(true);   

    // phone layout
    const [addMenuOpen, setAddMenuOpen] = useState(false);
    const [notesOpen, setNotesOpen] = useState(false);
    const [upcomingOpen, setUpcomingOpen] = useState(false);
    const scrollRef = useRef(null);

    // drag & drop
    const dragRef = useRef(null);            // live drag info (changes on every move, so not state)
    const dragFrame = useRef(null);          // auto-scroll animation frame
    const dragApi = useRef({});              // always points at this render's functions
    const suppressClickRef = useRef(false);  // a drop must not also count as a click
    const [dragView, setDragView] = useState(null); // { id, day, start, end } = the slot it will snap into
    const [dragGhost, setDragGhost] = useState(null); // { item } = the copy that follows the pointer
    const ghostRef = useRef(null);

    // customizable layout
    const [customizing, setCustomizing] = useState(false);
    const [layout, setLayout] = useState(DEFAULT_LAYOUT);
    const [layoutLoaded, setLayoutLoaded] = useState(false);
    const [isDesktop, setIsDesktop] = useState(false);
    const layoutRef = useRef(null);   // .planner-layout
    const sidebarRef = useRef(null);  // .planner-sidebar
    const layoutDragRef = useRef(null);

    // sticky notes
    const [stickies, setStickies] = useState([]);
    const [stickyMenuOpen, setStickyMenuOpen] = useState(false);
    const [stickyDraft, setStickyDraft] = useState({ shape: "square", color: "yellow", size: "m" });
    const [editingSticky, setEditingSticky] = useState(null); // { id, text } while typing
    const [stickiesHidden, setStickiesHidden] = useState(false);
    const stickyMenuRef = useRef(null);
    const stickyDragRef = useRef(null);

    // once: find the user and load the notes
    useEffect(() => {
        async function loadUser() {
            const {
                data: { user },
                error: userError,
            } = await supabase.auth.getUser();

            if (userError || !user) {
                window.location.href = "/login";
                return;
            }

            setUserId(user.id);

            const { data, error: notesError } = await supabase
                .from("notes")
                .select("*")
                .eq("user_id", user.id);

            if (notesError) {
                console.error("Greška pri učitavanju beleški:", notesError.message);
                return;
            }

            setNotes(
                data.map((note) => ({
                    id: note.id,
                    text: note.content,
                    isNew: false,
                }))
            );
        }

        loadUser();
    }, []);

    // every time the viewed week changes: load tasks + events
    useEffect(() => {
        if (!userId) {
            return;
        }

        let cancelled = false;

        async function loadWeek() {
            const [tasksResult, eventsResult] = await Promise.all([
                supabase
                    .from("tasks")
                    .select("*")
                    .eq("user_id", userId)
                    .lte("week_start", weekKey), // repeats from its start week onward
                supabase
                    .from("events")
                    .select("*")
                    .eq("user_id", userId)
                    .eq("week_start", weekKey), // only this week
            ]);

            // an older request finishing late must not overwrite a newer week
            if (cancelled) {
                return;
            }

            if (tasksResult.error || eventsResult.error) {
                console.error(
                    "Greška pri učitavanju:",
                    tasksResult.error || eventsResult.error
                );
                setDataLoading(false);
                return;
            }

            setTasks(
                tasksResult.data.map((item) => ({
                    ...item,
                    start: item.start_time,
                    end: item.end_time,
                    type: "task",
                }))
            );

            setEvents(
                eventsResult.data.map((item) => ({
                    ...item,
                    start: item.start_time,
                    end: item.end_time,
                    type: "event",
                }))
            );

            setDataLoading(false);
        }

        loadWeek();

        return () => {
            cancelled = true;
        };
    }, [userId, weekKey]);

    // close the week popups when clicking anywhere else
    useEffect(() => {
        function handleOutside(event) {
            if (
                weekPickerRef.current &&
                !weekPickerRef.current.contains(event.target)
            ) {
                setWeekPopupOpen(false);
                setJumpOpen(false);
                setJumpDate("");
            }
        }

        document.addEventListener("pointerdown", handleOutside);
        return () => document.removeEventListener("pointerdown", handleOutside);
    }, []);

    // On phones, start on today + the next day, near the current hour.
    // Runs on load and again whenever the screen becomes phone-sized
    // (rotating the phone, or switching on DevTools device mode after load).
    useEffect(() => {
        const phone = window.matchMedia("(max-width: 700px)");

        function scrollToNow() {
            const box = scrollRef.current;

            if (!box) {
                return;
            }

            const columns = box.querySelectorAll(".day-column");
            const cell = box.querySelector(".hour-cell");

            if (columns.length === 0 || !cell) {
                return;
            }

            const today = new Date();
            const hourHeight = cell.getBoundingClientRect().height;

            // all screens: current hour sits right under the day headers
            // (late in the day the table can't scroll that far, so it stops at the bottom)
            box.scrollTop = today.getHours() * hourHeight;

            // phones only: also jump sideways to today (two days are visible,
            // so Sunday can't be the first visible column)
            if (phone.matches) {
                const dayWidth = columns[0].getBoundingClientRect().width;
                box.scrollLeft = Math.min(getDayOfWeek(today), 5) * dayWidth;
            }
        }

        scrollToNow();

        // rotating a phone / toggling device mode re-applies it
        phone.addEventListener("change", scrollToNow);
        return () => phone.removeEventListener("change", scrollToNow);
    }, []);

    // When the site opens, whatever is happening right now lights up briefly.
    const [nowPulseIds, setNowPulseIds] = useState([]);
    const pulsedOnce = useRef(false);

    useEffect(() => {
        if (dataLoading || pulsedOnce.current) {
            return;
        }

        pulsedOnce.current = true;

        const now = new Date();
        const nowMinutes = now.getHours() * 60 + now.getMinutes();
        const today = days[getDayOfWeek(now)];

        const happeningNow = [...tasks, ...events]
            .filter(
                (item) =>
                    item.day === today &&
                    timeToMinutes(item.start) <= nowMinutes &&
                    nowMinutes < timeToMinutes(item.end)
            )
            .map((item) => item.id);

        if (happeningNow.length === 0) {
            return;
        }

        // small delay so the pulse starts after the page has scrolled into place
        const start = setTimeout(() => setNowPulseIds(happeningNow), 400);
        const stop = setTimeout(() => setNowPulseIds([]), 400 + 1800);

        return () => {
            clearTimeout(start);
            clearTimeout(stop);
        };
    }, [dataLoading, tasks, events]);

    function closeModal() {
        setAddingType(null);
        setSelectedCell(null);
    }

    function openModal(type) {
        setAddingType(type);
        setSelectedCell(null);
        setTaskName("");
        setEventName("");
        setStartTime("");
        setEndTime("");
    }

    // week navigation: arrows in the popup move one week at a time
    function changeWeek(step) {
        setViewedMonday((previous) => addWeeks(previous, step));
    }

    // plus button: pick a date, then confirm with the check button.
    // (Jumping on every change closed the picker on phones, because phones
    // fire "change" while you are still scrolling through the dates.)
    function jumpToDate(value) {
        if (!value) {
            return;
        }

        const picked = new Date(`${value}T00:00:00`);

        if (isNaN(picked)) {
            return;
        }

        setViewedMonday(getMonday(picked));
        setJumpOpen(false);
        setJumpDate("");
        setWeekPopupOpen(false);
    }

    // calendar button: opens the phone's / browser's own date picker.
    // The picked date only fills the text field (dd.mm.yyyy); you still confirm with the check button.
    function openNativePicker() {
        const input = datePickerRef.current;

        if (!input) {
            return;
        }

        // start the picker on the typed date, if it is a real one
        const typed = parseDMY(jumpDate);
        input.value = typed || "";

        if (typeof input.showPicker === "function") {
            try {
                input.showPicker();
                return;
            } catch (error) {
                // some browsers refuse showPicker, fall through
            }
        }

        input.focus();
        input.click();
    }

    // "2026-12-17" -> "17.12.2026"
    function pickFromCalendar(value) {
        if (!value) {
            return;
        }

        const [year, month, day] = value.split("-");
        setJumpDate(`${day}.${month}.${year}`);
    }

    // Notes work like iPhone Notes: the list shows your notes, tapping one opens it
    // full-page, the check button saves and closes it, the bin deletes it,
    // and an empty note disappears.
    function startNewNote() {
        const newNote = {
            id: crypto.randomUUID(),
            text: "",
            isNew: true,
        };

        setNotes((previous) => [...previous, newNote]);
        setEditingNoteId(newNote.id);
    }

    function changeNote(id, text) {
        setNotes((previous) =>
            previous.map((note) => (note.id === id ? { ...note, text } : note))
        );
    }

    async function finishNote(id) {
    const note = notes.find((item) => item.id === id);

    if (!note) {
        return;
    }

    const content = note.text.trim();

    // Ako je beleška prazna, uklanjamo je.
    if (!content) {
        setNotes((previous) =>
            previous.filter((item) => item.id !== id)
        );

        if (!note.isNew) {
            const { error } = await supabase
                .from("notes")
                .delete()
                .eq("id", id)
                .eq("user_id", userId);

            if (error) {
                console.error("Greška pri brisanju beleške:", error.message);
            }
        }

        setEditingNoteId(null);
        return;
    }

    // Nova beleška se upisuje u bazu.
    if (note.isNew) {
        const { error } = await supabase
            .from("notes")
            .insert({
                id: note.id,
                user_id: userId,
                content,
            });

        if (error) {
            console.error("Greška pri čuvanju beleške:", error.message);
            return;
        }

        setNotes((previous) =>
            previous.map((item) =>
                item.id === id
                    ? { ...item, text: content, isNew: false }
                    : item
            )
        );
    } else {
        // Postojeća beleška se ažurira.
        const { error } = await supabase
            .from("notes")
            .update({ content })
            .eq("id", id)
            .eq("user_id", userId);

        if (error) {
            console.error("Greška pri izmeni beleške:", error.message);
            return;
        }
    }

    setEditingNoteId(null);
}

    async function deleteNote(id) {
    const note = notes.find((item) => item.id === id);

    if (!note) {
        return;
    }

    if (!note.isNew) {
        const { error } = await supabase
            .from("notes")
            .delete()
            .eq("id", id)
            .eq("user_id", userId);

        if (error) {
            console.error("Greška pri brisanju beleške:", error.message);
            return;
        }
    }

    setNotes((previous) =>
        previous.filter((item) => item.id !== id)
    );

    if (editingNoteId === id) {
        setEditingNoteId(null);
    }
}
    function selectCell(day, hour) {
        if (!addingType) {
            return;
        }
        setSelectedCell({ day, hour });
        setStartTime(`${String(hour).padStart(2, "0")}:00`);
        setEndTime(
            hour === 23 ? "23:59" : `${String(hour + 1).padStart(2, "0")}:00`
        );
    }

    
async function saveItem() {
    const name =
        addingType === "task" ? taskName.trim() : eventName.trim();

    if (!name || !selectedCell || !userId) {
        return;
    }

    if (minutes(endTime) <= minutes(startTime)) {
        return;
    }

    // week_start = the week you are looking at.
    // For a task that is the week it starts repeating from.
    const newItem = {
        user_id: userId,
        name,
        day: selectedCell.day,
        start_time: startTime,
        end_time: endTime,
        description: "",
        week_start: weekKey,
    };

    const table = addingType === "task" ? "tasks" : "events";

    const { data, error } = await supabase
        .from(table)
        .insert(newItem)
        .select()
        .single();

    if (error) {
        console.error("Greška pri čuvanju:", error.message);
        return;
    }

    const savedItem = {
        ...data,
        start: data.start_time,
        end: data.end_time,
        type: addingType,
    };

    if (addingType === "task") {
        setTasks((previous) => [...previous, savedItem]);
        setTaskName("");
    } else {
        setEvents((previous) => [...previous, savedItem]);
        setEventName("");
    }

    setSelectedCell(null);
}

    function timeToMinutes(time) {
    const [hours, minutes] = time.split(":").map(Number);
    return hours * 60 + minutes;
    }

    function minutesToTime(totalMinutes) {
        const hours = Math.floor(totalMinutes / 60);
        const minutes = totalMinutes % 60;

        return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
    }

    // Position and size come from the CSS variable --hour-height, so the
    // blocks always line up with the grid (desktop, phone, window resize).
    function getItemStyle(item) {
        const startHours = minutes(item.start) / 60;
        const lengthHours = (minutes(item.end) - minutes(item.start)) / 60;

        return {
            top: `calc(var(--hour-height) * ${startHours} + 2px)`,
            height: `max(18px, calc(var(--hour-height) * ${lengthHours} - 4px))`,
        };
    }
    
    
// What the date field says compared to where the item is now.
// changed = false -> day / week stay exactly as they are in the database
function resolveEditDate() {
    const iso = parseDMY(editDate);

    if (!iso || !selectedItem) {
        return null;
    }

    if (iso === toKey(dateOfDay(viewedMonday, selectedItem.day))) {
        return { changed: false, day: selectedItem.day, weekStart: weekKey };
    }

    const picked = new Date(`${iso}T00:00:00`);

    return {
        changed: true,
        day: days[getDayOfWeek(picked)],
        weekStart: toKey(getMonday(picked)),
    };
}

// calendar button in the edit panel
function openEditDatePicker() {
    const input = editDatePickerRef.current;

    if (!input) {
        return;
    }

    input.value = parseDMY(editDate) || "";

    if (typeof input.showPicker === "function") {
        try {
            input.showPicker();
            return;
        } catch (error) {
            // fall through
        }
    }

    input.focus();
    input.click();
}

function pickEditDate(value) {
    if (!value) {
        return;
    }

    const [year, month, day] = value.split("-");
    setEditDate(`${day}.${month}.${year}`);
}

async function saveEdit() {
    if (selectedItem === null) {
        return;
    }

    // the badge was switched: Save moves the item to the other table
    if (editType !== selectedItem.type) {
        await convertItem();
        return;
    }

    const when = resolveEditDate();

    if (
        !when ||
        !edit.trim() ||
        minutes(endTime) <= minutes(startTime)
    ) {
        return;
    }

    const table = selectedItem.type === "task" ? "tasks" : "events";

    const changes = {
        name: edit.trim(),
        description: editDescription,
        start_time: startTime,
        end_time: endTime,
    };

    // only touch day / week when the date was really changed
    if (when.changed) {
        changes.day = when.day;
        changes.week_start = when.weekStart;
    }

    const { error } = await supabase
        .from(table)
        .update(changes)
        .eq("id", selectedItem.id)
        .eq("user_id", userId);

    if (error) {
        console.error("Greška pri izmeni:", error.message);
        return;
    }

    const setList = selectedItem.type === "task" ? setTasks : setEvents;

    // an event belongs to one week; a task shows from its start week onward
    const stillVisible =
        !when.changed ||
        (selectedItem.type === "event"
            ? when.weekStart === weekKey
            : when.weekStart <= weekKey);

    if (!stillVisible) {
        setList((previous) =>
            previous.filter((item) => item.id !== selectedItem.id)
        );
    } else {
        setList((previous) =>
            previous.map((item) =>
                item.id === selectedItem.id
                    ? {
                          ...item,
                          name: edit.trim(),
                          description: editDescription,
                          start: startTime,
                          end: endTime,
                          ...(when.changed
                              ? { day: when.day, week_start: when.weekStart }
                              : {}),
                      }
                    : item
            )
        );
    }

    setSelectedItem(null);
}


    
async function deleteItem() {
    if (selectedItem === null) {
        return;
    }

    const table = selectedItem.type === "task" ? "tasks" : "events";

    const { error } = await supabase
        .from(table)
        .delete()
        .eq("id", selectedItem.id)
        .eq("user_id", userId);

    if (error) {
        console.error("Greška pri brisanju:", error.message);
        return;
    }

    if (selectedItem.type === "task") {
        setTasks((previous) =>
            previous.filter((item) => item.id !== selectedItem.id)
        );
    } else {
        setEvents((previous) =>
            previous.filter((item) => item.id !== selectedItem.id)
        );
    }

    setSelectedItem(null);
}

    
// Task <-> event lives in two different tables, so "converting" means:
// 1. insert a copy into the other table (using what is currently in the edit form),
// 2. delete the original, 3. update the screen.
async function convertItem() {
    const when = selectedItem ? resolveEditDate() : null;

    if (
        selectedItem === null ||
        !userId ||
        !when ||
        !edit.trim() ||
        minutes(endTime) <= minutes(startTime)
    ) {
        return;
    }

    const toType = editType;
    const fromTable = selectedItem.type === "task" ? "tasks" : "events";
    const toTable = toType === "task" ? "tasks" : "events";

    const { data, error } = await supabase
        .from(toTable)
        .insert({
            user_id: userId,
            name: edit.trim(),
            day: when.day,
            start_time: startTime,
            end_time: endTime,
            description: editDescription,
            // the date field decides the week: an event lives in that week,
            // a task starts repeating from it
            week_start: when.weekStart,
        })
        .select()
        .single();

    if (error) {
        console.error("Greška pri pretvaranju:", error.message);
        return;
    }

    const { error: deleteError } = await supabase
        .from(fromTable)
        .delete()
        .eq("id", selectedItem.id)
        .eq("user_id", userId);

    if (deleteError) {
        console.error("Greška pri brisanju originala:", deleteError.message);
        // undo the copy so nothing ends up duplicated
        await supabase
            .from(toTable)
            .delete()
            .eq("id", data.id)
            .eq("user_id", userId);
        return;
    }

    const converted = {
        ...data,
        start: data.start_time,
        end: data.end_time,
        type: toType,
    };

    const visible =
        toType === "event"
            ? when.weekStart === weekKey
            : when.weekStart <= weekKey;

    if (toType === "event") {
        setTasks((previous) =>
            previous.filter((item) => item.id !== selectedItem.id)
        );

        if (visible) {
            setEvents((previous) => [...previous, converted]);
        }
    } else {
        setEvents((previous) =>
            previous.filter((item) => item.id !== selectedItem.id)
        );

        if (visible) {
            setTasks((previous) => [...previous, converted]);
        }
    }

    setSelectedItem(null);
}

async function deleteItems() {
    const taskIds = tasks
        .filter((item) => forDelete.includes(item.id))
        .map((item) => item.id);

    const eventIds = events
        .filter((item) => forDelete.includes(item.id))
        .map((item) => item.id);

    if (taskIds.length > 0) {
        const { error } = await supabase
            .from("tasks")
            .delete()
            .in("id", taskIds)
            .eq("user_id", userId);

        if (error) {
            console.error("Greška pri brisanju zadataka:", error.message);
            return;
        }
    }

    if (eventIds.length > 0) {
        const { error } = await supabase
            .from("events")
            .delete()
            .in("id", eventIds)
            .eq("user_id", userId);

        if (error) {
            console.error("Greška pri brisanju događaja:", error.message);
            return;
        }
    }

    setTasks((previous) =>
        previous.filter((item) => !taskIds.includes(item.id))
    );

    setEvents((previous) =>
        previous.filter((item) => !eventIds.includes(item.id))
    );

    setForDelete([]);
    setDeleteSelect(null);
    setSelectedItem(null);
}


    function cancelEdit() {
        setSelectedItem(null);
    }


    // phone: closes the right-hand drawer (edit / upcoming)
    function closeRightPanel() {
        setSelectedItem(null);
        setUpcomingOpen(false);
    }
    function closeNotes() {
    if (editingNoteId !== null) {
        finishNote(editingNoteId);
    } 
    setNotesOpen(false);
}

    // ---------------- drag & drop ----------------
    // Mouse: press a block, move a few pixels and it follows the pointer.
    // Touch: press and HOLD a moment, then drag (a quick swipe still scrolls the planner).
    function handleBlockPointerDown(e, item) {
        // not while selecting items for delete or while adding something
        if (deleteSelect || addingType || e.button > 0) {
            return;
        }

        const blockRect = e.currentTarget.getBoundingClientRect();
        const isTouch = e.pointerType === "touch";

        dragRef.current = {
            item,
            pointerId: e.pointerId,
            isTouch,
            startX: e.clientX,
            startY: e.clientY,
            lastX: e.clientX,
            lastY: e.clientY,
            grabOffsetY: e.clientY - blockRect.top, // where on the block you grabbed it
            grabOffsetX: e.clientX - blockRect.left,
            width: blockRect.width,
            height: blockRect.height,
            active: false,
            target: null,
            timer: null,
        };

        if (isTouch) {
            dragRef.current.timer = setTimeout(() => {
                if (dragRef.current && dragRef.current.item.id === item.id) {
                    dragApi.current.activateDrag();
                }
            }, LONG_PRESS_MS);
        }
    }

    function activateDrag() {
        const drag = dragRef.current;

        if (!drag) {
            return;
        }

        drag.active = true;
        document.body.style.userSelect = "none";
        setDragGhost({ item: drag.item });

        if (navigator.vibrate) {
            navigator.vibrate(15);
        }

        updateDragTarget();
        dragFrame.current = requestAnimationFrame(autoScrollStep);
    }

    // works out which day and time the block is hovering over
    function updateDragTarget() {
        const drag = dragRef.current;
        const box = scrollRef.current;

        if (!drag || !drag.active || !box) {
            return;
        }

        const bodies = box.querySelectorAll(".day-body");
        const cell = box.querySelector(".hour-cell");

        if (bodies.length === 0 || !cell) {
            return;
        }

        const hourHeight = cell.getBoundingClientRect().height;

        // day = the last column whose left edge is left of the pointer
        let dayIndex = 0;
        bodies.forEach((body, index) => {
            if (drag.lastX >= body.getBoundingClientRect().left) {
                dayIndex = index;
            }
        });

        // time = pointer height minus where you grabbed the block, snapped to DRAG_SNAP
        const duration = timeToMinutes(drag.item.end) - timeToMinutes(drag.item.start);
        const gridTop = bodies[0].getBoundingClientRect().top;
        const rawStart = ((drag.lastY - drag.grabOffsetY - gridTop) / hourHeight) * 60;
        const maxStart = 23 * 60 + 59 - duration;
        const start = Math.max(
            0,
            Math.min(Math.round(rawStart / DRAG_SNAP) * DRAG_SNAP, maxStart)
        );

        const next = {
            day: days[dayIndex],
            start: minutesToTime(start),
            end: minutesToTime(start + duration),
        };

        const previous = drag.target;

        if (previous && previous.day === next.day && previous.start === next.start) {
            return;
        }

        drag.target = next;
        setDragView({ id: drag.item.id, ...next });
    }

    // near the edge of the planner while dragging: scroll it
    function autoScrollStep() {
        const drag = dragRef.current;
        const box = scrollRef.current;

        if (!drag || !drag.active || !box) {
            return;
        }

        const rect = box.getBoundingClientRect();
        const edge = 56;
        const speed = 14;
        let dx = 0;
        let dy = 0;

        if (drag.lastY < rect.top + edge) {
            dy = -speed;
        } else if (drag.lastY > rect.bottom - edge) {
            dy = speed;
        }

        if (drag.lastX < rect.left + edge) {
            dx = -speed;
        } else if (drag.lastX > rect.right - edge) {
            dx = speed;
        }

        if (dx !== 0 || dy !== 0) {
            box.scrollBy(dx, dy);
            updateDragTarget();
        }

        dragFrame.current = requestAnimationFrame(autoScrollStep);
    }

    function endDrag() {
        const drag = dragRef.current;

        if (drag && drag.timer) {
            clearTimeout(drag.timer);
        }

        if (dragFrame.current) {
            cancelAnimationFrame(dragFrame.current);
            dragFrame.current = null;
        }

        document.body.style.userSelect = "";
        setDragGhost(null);
        dragRef.current = null;
        setDragView(null);
    }

    // the drop: update the screen immediately, then save; undo if saving fails
    async function commitDrag(drag) {
        const item = drag.item;
        const target = drag.target;

        if (
            !target ||
            (target.day === item.day &&
                target.start === item.start &&
                target.end === item.end)
        ) {
            return;
        }

        const isTask = item.type === "task";
        const setList = isTask ? setTasks : setEvents;

        const applyValues = (values) => (list) =>
            list.map((entry) =>
                entry.id === item.id ? { ...entry, ...values } : entry
            );

        setList(applyValues({ day: target.day, start: target.start, end: target.end }));

        // keep the edit panel in sync if this item is open there
        if (selectedItem && selectedItem.id === item.id) {
            setSelectedItem({
                ...selectedItem,
                day: target.day,
                start: target.start,
                end: target.end,
            });
            setStartTime(target.start);
            setEndTime(target.end);
            setEditDate(formatDMY(dateOfDay(viewedMonday, target.day)));
        }

        const { error } = await supabase
            .from(isTask ? "tasks" : "events")
            .update({
                day: target.day,
                start_time: target.start,
                end_time: target.end,
            })
            .eq("id", item.id)
            .eq("user_id", userId);

        if (error) {
            console.error("Greška pri premeštanju:", error.message);
            setList(applyValues({ day: item.day, start: item.start, end: item.end }));
        }
    }

    // the floating copy sticks to the pointer pixel by pixel (no snapping)
    function positionGhost() {
        const drag = dragRef.current;
        const ghost = ghostRef.current;

        if (!drag || !ghost) {
            return;
        }

        ghost.style.transform = `translate(${drag.lastX - drag.grabOffsetX}px, ${
            drag.lastY - drag.grabOffsetY
        }px)`;
    }

    dragApi.current = { activateDrag, updateDragTarget, endDrag, commitDrag, positionGhost };

    // pointer listeners live on the window, because the block can be
    // re-drawn in another column while you drag it
    useEffect(() => {
        function onMove(e) {
            const drag = dragRef.current;

            if (!drag || e.pointerId !== drag.pointerId) {
                return;
            }

            // mouse button released outside the window
            if (!drag.isTouch && e.buttons === 0) {
                dragApi.current.endDrag();
                return;
            }

            drag.lastX = e.clientX;
            drag.lastY = e.clientY;

            if (drag.active) {
                dragApi.current.positionGhost();
                dragApi.current.updateDragTarget();
                return;
            }

            const moved = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);

            if (drag.isTouch) {
                // finger moved before the long press: it is a scroll, not a drag
                if (moved > 10) {
                    dragApi.current.endDrag();
                }
                return;
            }

            if (moved >= 5) {
                dragApi.current.activateDrag();
            }
        }

        function onUp(e) {
            const drag = dragRef.current;

            if (!drag || e.pointerId !== drag.pointerId) {
                return;
            }

            const wasActive = drag.active;

            if (wasActive) {
                suppressClickRef.current = true;
                setTimeout(() => {
                    suppressClickRef.current = false;
                }, 80);
            }

            dragApi.current.endDrag();

            if (wasActive) {
                dragApi.current.commitDrag(drag);
            }
        }

        function onCancel(e) {
            const drag = dragRef.current;

            if (drag && e.pointerId === drag.pointerId) {
                dragApi.current.endDrag();
            }
        }

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onCancel);

        return () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onCancel);
        };
    }, []);

    // touch: once a drag is active the planner must not scroll under the finger
    useEffect(() => {
        const box = scrollRef.current;

        if (!box) {
            return;
        }

        function blockScroll(e) {
            if (dragRef.current && dragRef.current.active) {
                e.preventDefault();
            }
        }

        box.addEventListener("touchmove", blockScroll, { passive: false });
        return () => box.removeEventListener("touchmove", blockScroll);
    }, []);

    // ---------------- customizable layout ----------------
    // the layout only applies on desktop; phones keep their own design
    useEffect(() => {
        const query = window.matchMedia("(min-width: 701px)");

        function update() {
            setIsDesktop(query.matches);
        }

        update();
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, []);

    // load the saved layout once
    useEffect(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY));

            if (saved) {
                setLayout(sanitizeLayout(saved));
            }
        } catch (error) {
            // no saved layout, or storage is blocked: keep the default
        }

        setLayoutLoaded(true);
    }, []);

    // save it whenever it changes
    useEffect(() => {
        if (!layoutLoaded) {
            return;
        }

        try {
            localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
        } catch (error) {
            // storage blocked: the layout just will not be remembered
        }
    }, [layout, layoutLoaded]);

    function gapOf(element, property) {
        return parseFloat(getComputedStyle(element)[property]) || 0;
    }

    function startLayoutDrag(e, kind) {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        layoutDragRef.current = { kind, pointerId: e.pointerId };
    }

    function moveLayoutDrag(e) {
        const drag = layoutDragRef.current;

        if (!drag || e.pointerId !== drag.pointerId) {
            return;
        }

        if (drag.kind === "column") {
            // table | sidebar: the line sits in the middle of the gap
            const box = layoutRef.current.getBoundingClientRect();
            const gap = gapOf(layoutRef.current, "columnGap");
            const fromEdge = layout.sidebarLeft
                ? e.clientX - box.left
                : box.right - e.clientX;
            const raw = ((fromEdge - gap / 2) / (box.width - gap)) * 100;

            setLayout((previous) => ({
                ...previous,
                sidebarShare: snapShare(raw, 20, 45),
            }));
        } else {
            // upper panel | lower panel
            const box = sidebarRef.current.getBoundingClientRect();
            const gap = gapOf(sidebarRef.current, "rowGap");
            const raw = ((e.clientY - box.top - gap / 2) / (box.height - gap)) * 100;

            setLayout((previous) => ({
                ...previous,
                topShare: snapShare(raw, 25, 75),
            }));
        }
    }

    function endLayoutDrag() {
        layoutDragRef.current = null;
    }

    // inline styles, desktop only (so the phone layout is never touched)
    const layoutStyle = isDesktop
        ? {
              gridTemplateColumns: layout.sidebarLeft
                  ? `minmax(0, ${layout.sidebarShare}fr) minmax(0, ${100 - layout.sidebarShare}fr)`
                  : `minmax(0, ${100 - layout.sidebarShare}fr) minmax(0, ${layout.sidebarShare}fr)`,
          }
        : undefined;

    const sidebarStyle = isDesktop
        ? {
              gridTemplateRows: `minmax(0, ${layout.topShare}fr) minmax(0, ${100 - layout.topShare}fr)`,
              order: layout.sidebarLeft ? -1 : 0,
              position: "relative",
          }
        : undefined;

    const notesStyle = isDesktop ? { order: layout.swapPanels ? 1 : 0 } : undefined;
    const editPanelStyle = isDesktop ? { order: layout.swapPanels ? -1 : 0 } : undefined;

    // ---------------- sticky notes ----------------
    // load them once the user is known
    useEffect(() => {
        if (!userId) {
            return;
        }

        let cancelled = false;

        async function loadStickies() {
            const { data, error } = await supabase
                .from("sticky_notes")
                .select("*")
                .eq("user_id", userId);

            if (cancelled) {
                return;
            }

            if (error) {
                console.error("Greška pri učitavanju stikera:", error.message);
                return;
            }

            setStickies(data.map(mapSticky));
        }

        loadStickies();

        return () => {
            cancelled = true;
        };
    }, [userId]);

    // "hide notes" is remembered in this browser
    useEffect(() => {
        try {
            setStickiesHidden(localStorage.getItem("planner-stickies-hidden") === "1");
        } catch (error) {
            // storage blocked: notes simply start visible
        }
    }, []);

    function toggleStickiesHidden() {
        setStickiesHidden((hidden) => {
            try {
                localStorage.setItem("planner-stickies-hidden", hidden ? "0" : "1");
            } catch (error) {
                // ignore
            }

            return !hidden;
        });
    }

    // close the sticky menu when clicking anywhere else
    useEffect(() => {
        function handleOutside(event) {
            if (
                stickyMenuRef.current &&
                !stickyMenuRef.current.contains(event.target)
            ) {
                setStickyMenuOpen(false);
            }
        }

        document.addEventListener("pointerdown", handleOutside);
        return () => document.removeEventListener("pointerdown", handleOutside);
    }, []);

    async function saveStickyFields(id, fields) {
        const { error } = await supabase
            .from("sticky_notes")
            .update(fields)
            .eq("id", id)
            .eq("user_id", userId);

        if (error) {
            console.error("Greška pri čuvanju stikera:", error.message);
        }
    }

    async function addSticky() {
        if (!userId || stickies.length >= STICKY_MAX) {
            return;
        }

        const topZ = stickies.reduce((highest, note) => Math.max(highest, note.z), 0);

        const { data, error } = await supabase
            .from("sticky_notes")
            .insert({
                user_id: userId,
                text: "",
                color: stickyDraft.color,
                shape: stickyDraft.shape,
                size: stickyDraft.size,
                x: 35 + Math.round(Math.random() * 10),   // near the middle, % of the screen
                y: 25 + Math.round(Math.random() * 10),
                z: topZ + 1,
                tilt: Math.round((Math.random() * 6 - 3) * 2) / 2, // a slight tilt, like a real one
            })
            .select()
            .single();

        if (error) {
            console.error("Greška pri pravljenju stikera:", error.message);
            return;
        }

        setStickies((previous) => [...previous, mapSticky(data)]);
        setEditingSticky({ id: data.id, text: "" });
        setStickiesHidden(false);
        setStickyMenuOpen(false);
    }

    async function deleteSticky(id) {
        const { error } = await supabase
            .from("sticky_notes")
            .delete()
            .eq("id", id)
            .eq("user_id", userId);

        if (error) {
            console.error("Greška pri brisanju stikera:", error.message);
            return;
        }

        setStickies((previous) => previous.filter((note) => note.id !== id));

        if (editingSticky && editingSticky.id === id) {
            setEditingSticky(null);
        }
    }

    // typing finished (clicked elsewhere / Enter): an empty note disappears
    async function finishStickyEdit() {
        const editing = editingSticky;

        if (!editing) {
            return;
        }

        setEditingSticky(null);

        const text = editing.text.trim();

        if (!text) {
            await deleteSticky(editing.id);
            return;
        }

        setStickies((previous) =>
            previous.map((note) => (note.id === editing.id ? { ...note, text } : note))
        );
        await saveStickyFields(editing.id, { text });
    }

    // press = bring to front, move a few pixels = drag, release without moving = edit
    function handleStickyPointerDown(e, note) {
        if (
            e.button > 0 ||
            (editingSticky && editingSticky.id === note.id) ||
            e.target.closest(".sticky-delete")
        ) {
            return;
        }

        e.currentTarget.setPointerCapture(e.pointerId);

        const topZ = stickies.reduce((highest, item) => Math.max(highest, item.z), 0);
        const newZ = note.z >= topZ ? note.z : topZ + 1;

        stickyDragRef.current = {
            id: note.id,
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            noteX: note.x,
            noteY: note.y,
            moved: false,
            zChanged: newZ !== note.z,
        };

        if (newZ !== note.z) {
            setStickies((previous) =>
                previous.map((item) => (item.id === note.id ? { ...item, z: newZ } : item))
            );
        }
    }

    function handleStickyPointerMove(e, note) {
        const drag = stickyDragRef.current;

        if (!drag || drag.id !== note.id || e.pointerId !== drag.pointerId) {
            return;
        }

        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;

        if (!drag.moved && Math.hypot(dx, dy) < 5) {
            return;
        }

        drag.moved = true;

        // positions are percentages of the screen, so they survive other screen sizes
        const size = STICKY_SIZES[note.size] || STICKY_SIZES.m;
        const definition = STICKY_SHAPES[note.shape] || STICKY_SHAPES.square;
        const maxX = Math.max(0, 100 - (size.width / window.innerWidth) * 100);
        const maxY = Math.max(
            0,
            100 - ((size.width * definition.ratio) / window.innerHeight) * 100
        );

        const x = Math.min(maxX, Math.max(0, drag.noteX + (dx / window.innerWidth) * 100));
        const y = Math.min(maxY, Math.max(0, drag.noteY + (dy / window.innerHeight) * 100));

        setStickies((previous) =>
            previous.map((item) =>
                item.id === note.id
                    ? { ...item, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }
                    : item
            )
        );
    }

    function handleStickyPointerUp(e, note) {
        const drag = stickyDragRef.current;

        if (!drag || drag.id !== note.id || e.pointerId !== drag.pointerId) {
            return;
        }

        stickyDragRef.current = null;

        const current = stickies.find((item) => item.id === note.id);

        if (!current) {
            return;
        }

        if (!drag.moved) {
            // just a click: start typing
            setEditingSticky({ id: note.id, text: current.text });

            if (drag.zChanged) {
                saveStickyFields(note.id, { z: current.z });
            }

            return;
        }

        saveStickyFields(note.id, { x: current.x, y: current.y, z: current.z });
    }

    const rightPanelOpen =
        upcomingOpen || (selectedItem !== null && deleteSelect == null);

    const editingNote = notes.find((note) => note.id === editingNoteId) || null;

    // "1h 30m" next to the time inputs in the edit panel
    const editDuration =
        startTime && endTime ? minutes(endTime) - minutes(startTime) : 0;
    const editDurationText =
        editDuration > 0
            ? [
                  Math.floor(editDuration / 60) ? `${Math.floor(editDuration / 60)}h` : "",
                  editDuration % 60 ? `${editDuration % 60}m` : "",
              ]
                  .filter(Boolean)
                  .join(" ")
            : "";

    // weekday name of the date typed in the edit panel ("Thursday")
    const editDateISO = parseDMY(editDate);
    const editDateDay = editDateISO
        ? days[getDayOfWeek(new Date(`${editDateISO}T00:00:00`))]
        : "";

    const allItems = [...tasks, ...events].map((item) =>
        dragView && dragView.id === item.id
            ? { ...item, day: dragView.day, start: dragView.start, end: dragView.end }
            : item
    );

    return (
        <div className={`planner-page ${addMenuOpen ? "menu-open" : ""}`}>
            <header className="planner-topbar">
                <div className="brand">
                    <span className="brand-mark" />
                    Planner
                </div>
                <div className="topbar-actions">
                    <div className="delete-buttons-row">
                        {showTransformButton && (
                            <button
                                className="transform-button"
                                type="button"
                                onClick={() => {setDeleteSelect(null),
                                    setShowTransformButton(false),
                                    setForDelete([]),
                                    setSelectedItem(null);
                                }}
                            >
                                <span className="delete-x">×</span>
                            </button>
                        )}
                        <div className={`top-delete-wrapper ${deleteSelect ? "delete-active" : ""}`}>
                            <button
                                className="edit-delete-button top-delete-button"
                                type="button"
                                onClick={() => {
                                    if (deleteSelect === null) {
                                        setDeleteSelect(true)
                                        setTimeout(() => {
                                        setShowTransformButton(true);
                                    }, 300);;
                                    } else if(deleteSelect !== null && forDelete.length === 0){
                                    }
                                    else{
                                         setShowDeleteModal(true);
                                    }
                                }}
                            >
                                <span className="delete-label">Delete</span>
                                <span className="delete-x">🗑</span>
                            </button>
                        </div>
                        {showDeleteModal && (
                        <div className="modal-overlay-delete">
                            <div className="delete-modal">
                                <div className="delete-modal-heading">
                                </div>

                                <p className="delete-modal-message">
                                    This {addingType == "task" ? "task" : "event"} will be deleted from your planner.
                                </p>

                                <div className="delete-modal-actions">
                                    <button
                                        className="delete-modal-cancel"
                                        onClick={() => setShowDeleteModal(false)}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        className="delete-modal-confirm"
                                        onClick={() => {
                                            setShowDeleteModal(false);
                                            setShowTransformButton(false);
                                            deleteItems();
                                        }}
                                    >
                                        I know, delete it.
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                    </div>
                    <div className="week-controls" ref={weekPickerRef}>
                        <button
                            type="button"
                            className={`week-paragraph week-home ${isCurrentWeek ? "is-current" : ""}`}
                            title="Back to this week"
                            disabled={isCurrentWeek}
                            onClick={() => {
                                setViewedMonday(getMonday(new Date()));
                                setWeekPopupOpen(false);
                                setJumpOpen(false);
                                setJumpDate("");
                            }}
                        >
                            Week:
                        </button>
                        <button
                            className="week-button"
                            type="button"
                            onClick={() => {
                                setWeekPopupOpen((open) => !open);
                                setJumpOpen(false);
                                setJumpDate("");
                            }}
                        >
                            {weekLabel}
                            <span className="week-year">{yearLabel}</span>
                        </button>
                        <button
                            className="plus-button"
                            type="button"
                            onClick={() => {
                                setJumpOpen((open) => !open);
                                setWeekPopupOpen(false);
                                setJumpDate("");
                            }}
                        >
                            ＋
                        </button>

                        {weekPopupOpen && (
                            <div className="week-popup">
                                <div className="week-popup-row">
                                    <button
                                        type="button"
                                        className="week-arrow"
                                        aria-label="Previous week"
                                        onClick={() => changeWeek(-1)}
                                    >
                                        ‹
                                    </button>
                                    <div className="week-popup-text">
                                        <strong>{weekLabel}</strong>
                                        <span>{yearLabel} · {weekHint}</span>
                                    </div>
                                    <button
                                        type="button"
                                        className="week-arrow"
                                        aria-label="Next week"
                                        onClick={() => changeWeek(1)}
                                    >
                                        ›
                                    </button>
                                </div>
                                {!isCurrentWeek && (
                                    <button
                                        type="button"
                                        className="week-today"
                                        onClick={() => setViewedMonday(getMonday(new Date()))}
                                    >
                                        Back to this week
                                    </button>
                                )}
                            </div>
                        )}

                        {jumpOpen && (
                            <div className="week-popup">
                                <div className="jump-label">
                                    Go to date
                                    <div className="jump-row">
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            placeholder="dd.mm.yyyy"
                                            maxLength={10}
                                            className={`jump-input ${
                                                jumpDate.length === 10 && !parseDMY(jumpDate)
                                                    ? "is-invalid"
                                                    : ""
                                            }`}
                                            value={jumpDate}
                                            onChange={(event) => setJumpDate(maskDMY(event.target.value))}
                                            onKeyDown={(event) => {
                                                if (event.key === "Enter") {
                                                    jumpToDate(parseDMY(jumpDate));
                                                }
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="jump-calendar"
                                            aria-label="Pick from calendar"
                                            onClick={openNativePicker}
                                        >
                                            📅
                                        </button>
                                        <input
                                            ref={datePickerRef}
                                            type="date"
                                            tabIndex={-1}
                                            aria-hidden="true"
                                            onChange={(event) => pickFromCalendar(event.target.value)}
                                            style={{
                                                position: "absolute",
                                                width: 0,
                                                height: 0,
                                                opacity: 0,
                                                pointerEvents: "none",
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="jump-go"
                                            aria-label="Go to this date"
                                            onClick={() => jumpToDate(parseDMY(jumpDate))}
                                        >
                                            ✔
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                    <button
                        className="cancel-mode-button"
                        onClick={() => {
                            closeModal();
                            setAddMenuOpen(false);
                        }}
                    >
                        ✔
                    </button>

                    <button
                        className="event-button"
                        onClick={() => openModal("event")}
                    >
                        <span className="button-symbol">+</span>
                        Add Event
                    </button>

                    <button
                        className="task-button"
                        onClick={() => openModal("task")}
                    >
                        <span className="button-symbol">+</span>
                        Add Task
                    </button>

                    <button
                        className="fab-button"
                        type="button"
                        aria-label="Add event or task"
                        onClick={() => {
                            if (addingType) {
                                // "+" also ends the current add mode and closes the menu
                                closeModal();
                                setAddMenuOpen(false);
                            } else {
                                setAddMenuOpen((previous) => !previous);
                            }
                        }}
                    >
                        +
                    </button>

                    <button
                        className={`customize-button ${customizing ? "is-active" : ""}`}
                        type="button"
                        title="Resize and arrange the panels"
                        onClick={() => setCustomizing((open) => !open)}
                    >
                        <span className="customize-icon">⚙</span>
                        <span className="customize-label">{customizing ? "Done" : "Layout"}</span>
                    </button>

                    <div className="sticky-menu-wrap" ref={stickyMenuRef}>
                        <button
                            className={`customize-button ${stickyMenuOpen ? "is-active" : ""}`}
                            type="button"
                            title="Add a sticky note"
                            onClick={() => setStickyMenuOpen((open) => !open)}
                        >
                            <span className="customize-icon">📌</span>
                            <span className="customize-label">Sticky</span>
                        </button>

                        {stickyMenuOpen && (
                            <div className="sticky-popover">
                                <div className="sticky-popover-title">New sticky note</div>

                                <div className="sticky-pick-row">
                                    {Object.entries(STICKY_SHAPES).map(([key, definition]) => (
                                        <button
                                            key={key}
                                            type="button"
                                            title={definition.label}
                                            className={`sticky-pick ${
                                                stickyDraft.shape === key ? "is-selected" : ""
                                            }`}
                                            onClick={() =>
                                                setStickyDraft((previous) => ({ ...previous, shape: key }))
                                            }
                                        >
                                            <StickyShapeIcon
                                                shapeKey={key}
                                                color={STICKY_COLORS[stickyDraft.color]}
                                            />
                                        </button>
                                    ))}
                                </div>

                                <div className="sticky-pick-row">
                                    {Object.entries(STICKY_COLORS).map(([key, color]) => (
                                        <button
                                            key={key}
                                            type="button"
                                            title={key}
                                            aria-label={key}
                                            className={`sticky-swatch ${
                                                stickyDraft.color === key ? "is-selected" : ""
                                            }`}
                                            style={{ background: color }}
                                            onClick={() =>
                                                setStickyDraft((previous) => ({ ...previous, color: key }))
                                            }
                                        />
                                    ))}
                                </div>

                                <div className="sticky-pick-row">
                                    {Object.keys(STICKY_SIZES).map((key) => (
                                        <button
                                            key={key}
                                            type="button"
                                            className={`sticky-size ${
                                                stickyDraft.size === key ? "is-selected" : ""
                                            }`}
                                            onClick={() =>
                                                setStickyDraft((previous) => ({ ...previous, size: key }))
                                            }
                                        >
                                            {key.toUpperCase()}
                                        </button>
                                    ))}
                                </div>

                                <button
                                    type="button"
                                    className="sticky-add"
                                    disabled={stickies.length >= STICKY_MAX}
                                    onClick={addSticky}
                                >
                                    Add note
                                </button>

                                <div className="sticky-popover-foot">
                                    <span>
                                        {stickies.length}/{STICKY_MAX}
                                    </span>
                                    <button type="button" onClick={toggleStickiesHidden}>
                                        {stickiesHidden ? "Show notes" : "Hide notes"}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </header>
            <div
                className={`planner-layout ${customizing && isDesktop ? "is-customizing" : ""}`}
                ref={layoutRef}
                style={layoutStyle}
            >
                <div className="planner-scroll" ref={scrollRef}>
                <section className="planner-table-wrapper">
                    <div className="schedule">
                        <div className="time-column">
                            <div className="day-header time-header">
                                Time
                            </div>

                            {hours.map((hour) => (
                                <div className="hour-label" key={hour}>
                                    <span className="hour-full">
                                        {formatTime(
                                            `${String(hour).padStart(2, "0")}:00`
                                        )}
                                    </span>
                                    <span className="hour-short">{formatHour(hour)}</span>
                                </div>
                            ))}
                        </div>

                        {days.map((day) => (
                            <div className="day-column" key={day}>
                                <div className={`day-header ${isCurrentWeek && days.indexOf(day) === getDayOfWeek(new Date()) ? "is-today" : ""}`}>
                                    <span className="day-date">{
                                    getDateForDay(startOfWeek, days.indexOf(day))}</span>
                                    <span>{day}</span>  
                                </div>
                                <div className="day-body">
                                    {hours.map((hour) => (
                                        <div
                                            className={`hour-cell ${
                                                addingType === "task"
                                                    ? "hour-cell-task-active"
                                                    : addingType === "event"
                                                        ? "hour-cell-event-active"
                                                        : ""
                                            }`}
                                            key={hour}
                                            onClick={() =>
                                                selectCell(day, hour)
                                            }
                                        />
                                    ))}

                                    {allItems
                                        .filter((item) => item.day === day)
                                        .map((item) => (
                                            <button onClick={() => {
                                                if (suppressClickRef.current) {
                                                    suppressClickRef.current = false;
                                                    return;
                                                }
                                                setSelectedItem(item);
                                                setEditType(item.type);
                                                setEditDate(formatDMY(dateOfDay(startOfWeek, item.day)));
                                                setEdit(item.name);
                                                setStartTime(item.start);
                                                setEndTime(item.end);
                                                setEditDescription(item.description || "");
                                                {if(deleteSelect){
                                                    if(forDelete.includes(item.id)) {
                                                    setForDelete((previous) =>
                                                    previous.filter((currentId) => currentId !== item.id)
                                                );
                                                }
                                                    else{
                                                        setForDelete((previous) => [...previous, item.id]);
                                                    }
                                                }
                                                }}}
                                                key={item.id}
                                                className={`${item.type === "event" ? "event-block" : "task-block"} ${
                                                deleteSelect && forDelete.includes(item.id)
                                                    ? "item-selected"
                                                    : ""
                                            } ${nowPulseIds.includes(item.id) ? "item-now" : ""} ${
                                                dragView && dragView.id === item.id ? "item-dragging" : ""
                                            }`}
                                                
                                                style={getItemStyle(item)}
                                                onPointerDown={(e) => handleBlockPointerDown(e, item)}
                                                onContextMenu={(e) => {
                                                    if (dragRef.current) {
                                                        e.preventDefault(); // long-press menu on phones
                                                    }
                                                }}
                                            >
                                                <span className="item-name">
                                                    {item.name}
                                                </span>

                                                <span className="item-time">
                                                    {formatTime(item.start)}
                                                    {" - "}
                                                    {formatTime(item.end)}
                                                </span>
                                                <div
                                                className="resize-handle"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    e.preventDefault();
                                                }}
                                                onPointerDown={(e) => {
                                                    e.stopPropagation();
                                                    e.preventDefault();
                                                    setResizing({
                                                        item: item,
                                                        startY: e.clientY,
                                                        originalEnd: timeToMinutes(item.end),
                                                    });

                                                    e.currentTarget.setPointerCapture(e.pointerId);
                                                }}
                                                onPointerMove={(e) => {
                                                if (resizing === null) {
                                                    return;
                                                }

                                                const hourHeight = e.currentTarget.closest(".day-body").querySelector(".hour-cell").getBoundingClientRect().height;
                                                const minuteHeight = hourHeight / 60;

                                                const difference = e.clientY - resizing.startY;
                                                const minutesDifference = Math.round(difference / minuteHeight / 5) * 5;

                                                let newEnd = Math.min(resizing.originalEnd + minutesDifference, 23 * 60 + 59);

                                                const start = timeToMinutes(resizing.item.start);

                                                if (newEnd < start + 15) {
                                                    newEnd = Math.min(start + 15, 23 * 60 + 59);
                                                }

                                                if (resizing.item.type === "event") {
                                                    setEvents((previous) =>
                                                        previous.map((event) => {
                                                            if (event.id === resizing.item.id) {
                                                                return { ...event, end: minutesToTime(newEnd) };
                                                            }

                                                            return event;
                                                        })
                                                    );
                                                } else {
                                                    setTasks((previous) =>
                                                        previous.map((task) => {
                                                            if (task.id === resizing.item.id) {
                                                                return { ...task, end: minutesToTime(newEnd) };
                                                            }

                                                            return task;
                                                        })
                                                    );
                                                }
                                            }}
                                                onPointerUp={async () => {
                                                if (!resizing) {
                                                    return;
                                                }

                                                const item = resizing.item;
                                                const table = item.type === "task" ? "tasks" : "events";

                                                const currentItems = item.type === "task" ? tasks : events;

                                                const updatedItem = currentItems.find(
                                                    (current) => current.id === item.id
                                                );

                                                setResizing(null);

                                                if (!updatedItem) {
                                                    return;
                                                }

                                                const { error } = await supabase
                                                    .from(table)
                                                    .update({
                                                        end_time: updatedItem.end,
                                                    })
                                                    .eq("id", item.id)
                                                    .eq("user_id", userId);

                                                if (error) {
                                                    console.error("Greška pri čuvanju trajanja:", error.message);
                                                }
                                            }}
                                            />
                                            </button>
                                        ))}
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
                </div>
                <aside className="planner-sidebar" ref={sidebarRef} style={sidebarStyle}>
                    {customizing && isDesktop && (
                        <>
                            <div
                                className={`layout-handle layout-handle-column ${
                                    layout.sidebarLeft ? "on-right" : "on-left"
                                }`}
                                title="Drag to resize the sidebar"
                                onPointerDown={(e) => startLayoutDrag(e, "column")}
                                onPointerMove={moveLayoutDrag}
                                onPointerUp={endLayoutDrag}
                                onPointerCancel={endLayoutDrag}
                            >
                                <span className="layout-handle-grip" />
                                <span className="layout-handle-value">{layout.sidebarShare}%</span>
                            </div>
                            <div
                                className="layout-handle layout-handle-row"
                                style={{
                                    top: `calc((100% - 16px) * ${layout.topShare / 100} + 8px)`,
                                }}
                                title="Drag to resize the panels"
                                onPointerDown={(e) => startLayoutDrag(e, "row")}
                                onPointerMove={moveLayoutDrag}
                                onPointerUp={endLayoutDrag}
                                onPointerCancel={endLayoutDrag}
                            >
                                <span className="layout-handle-grip" />
                                <span className="layout-handle-value">{layout.topShare}%</span>
                            </div>
                        </>
                    )}
                    <section className={`notes-panel ${notesOpen ? "is-open" : ""}`} style={notesStyle}>
                        <button
                            className="drawer-close"
                            type="button"
                            onClick={closeNotes}
                        >
                            ‹ Back
                        </button>

                        {editingNote ? (
                            <div className="note-editor">
                                <div className="note-editor-bar">
                                    <button
                                        className="note-editor-delete"
                                        type="button"
                                        aria-label="Delete note"
                                        onClick={() => deleteNote(editingNote.id)}
                                    >
                                        🗑
                                    </button>
                                    <button
                                        className="note-editor-done"
                                        type="button"
                                        aria-label="Save note"
                                        onClick={() => finishNote(editingNote.id)}
                                    >
                                        ✔
                                    </button>
                                </div>

                                <textarea
                                    className="note-editor-text"
                                    autoFocus
                                    value={editingNote.text}
                                    placeholder="Write something..."
                                    onChange={(event) =>
                                        changeNote(editingNote.id, event.target.value)
                                    }
                                />
                            </div>
                        ) : (
                            <>
                                <div className="notes-heading">
                                    <div>
                                        <h1 className="header-font">Notes</h1>
                                        <div className="day-date-notes">
                                            <p>{days[getDayOfWeek(new Date())]}</p>
                                            <p>{currentDay}</p>
                                        </div>
                                    </div>

                                    <button
                                        className="notes-new"
                                        type="button"
                                        onClick={startNewNote}
                                    >
                                        ＋ New
                                    </button>
                                </div>

                                <div className="notes-page" onClick={startNewNote}>
                                    {notes.length === 0 && (
                                        <p className="notes-empty">
                                            Tap anywhere to write a note
                                        </p>
                                    )}

                                    {notes.map((note) => {
                                        const { title, preview } = splitNote(note.text);

                                        return (
                                            <button
                                                className="note-item"
                                                type="button"
                                                key={note.id}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    setEditingNoteId(note.id);
                                                }}
                                            >
                                                <span className="note-title">{title}</span>
                                                <span className="note-preview">
                                                    {preview || "No additional text"}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </>
                        )}
                    </section>
                    <section className={`down-right-panel ${rightPanelOpen ? "is-open" : ""}`} style={editPanelStyle}>
                            <button
                                className="drawer-close"
                                type="button"
                                onClick={closeRightPanel}
                            >
                                ‹ Back
                            </button>
                            {(selectedItem !== null && deleteSelect == null) ? (        
                                    <div className="edit-description-panel">
                                        <div className="edit-description-container">
                                            <div className="edit-top-row">
                                                <input
                                                    id="edit-title"
                                                    className="edit-title-input"
                                                    aria-label="Title"
                                                    value={edit}
                                                    onChange={(e) => setEdit(e.target.value)}
                                                    placeholder={editType === "event" ? "Event name" : "Task name"}
                                                />
                                                <button
                                                    type="button"
                                                    className={`edit-badge edit-badge-button ${
                                                        editType !== selectedItem.type ? "is-changed" : ""
                                                    }`}
                                                    title="Click to switch between task and event, then press Save"
                                                    onClick={() =>
                                                        setEditType((previous) =>
                                                            previous === "task" ? "event" : "task"
                                                        )
                                                    }
                                                >
                                                    {editType === "event" ? "Event" : "Task"} ⇄
                                                </button>
                                            </div>

                                            <div className="edit-meta-row">
                                                <input
                                                    type="text"
                                                    inputMode="numeric"
                                                    placeholder="dd.mm.yyyy"
                                                    maxLength={10}
                                                    aria-label="Date"
                                                    className={`edit-date-input ${
                                                        editDate.length === 10 && !editDateISO
                                                            ? "is-invalid"
                                                            : ""
                                                    }`}
                                                    value={editDate}
                                                    onChange={(event) =>
                                                        setEditDate(maskDMY(event.target.value))
                                                    }
                                                />
                                                <button
                                                    type="button"
                                                    className="jump-calendar"
                                                    aria-label="Pick from calendar"
                                                    onClick={openEditDatePicker}
                                                >
                                                    📅
                                                </button>
                                                <input
                                                    ref={editDatePickerRef}
                                                    type="date"
                                                    tabIndex={-1}
                                                    aria-hidden="true"
                                                    onChange={(event) => pickEditDate(event.target.value)}
                                                    style={{
                                                        position: "absolute",
                                                        width: 0,
                                                        height: 0,
                                                        opacity: 0,
                                                        pointerEvents: "none",
                                                    }}
                                                />
                                                <span className="edit-date-day">{editDateDay}</span>
                                                {editType === "task" && (
                                                    <span
                                                        className="edit-date-chip"
                                                        title="Repeats every week, starting from this date"
                                                    >
                                                        ↻ weekly
                                                    </span>
                                                )}
                                            </div>

                                            <div className="edit-time-row">
                                                <input
                                                    type="time"
                                                    className="edit-time-input"
                                                    aria-label="Start time"
                                                    value={startTime}
                                                    onChange={(event) => setStartTime(event.target.value)}
                                                />
                                                <span className="edit-time-arrow">→</span>
                                                <input
                                                    type="time"
                                                    className="edit-time-input"
                                                    aria-label="End time"
                                                    value={endTime}
                                                    onChange={(event) => setEndTime(event.target.value)}
                                                />
                                                <span className="edit-duration">{editDurationText}</span>
                                            </div>

                                            <textarea
                                                id="edit-description"
                                                className="edit-description-input"
                                                aria-label="Description"
                                                value={editDescription}
                                                onChange={(e) => setEditDescription(e.target.value)}
                                                placeholder="Add details..."
                                            />

                                            <div className="edit-actions">
                                                <button
                                                    className="delete-x"
                                                    type="button"
                                                    aria-label="Delete"
                                                    title="Delete"
                                                    onClick={deleteItem}
                                                >
                                                    🗑
                                                </button>

                                                <div className="edit-actions-right">
                                                    <button
                                                        className="edit-cancel-button"
                                                        type="button"
                                                        onClick={cancelEdit}
                                                    >
                                                        Cancel
                                                    </button>

                                                    <button
                                                        className="edit-button"
                                                        type="button"
                                                        onClick={saveEdit}
                                                    >
                                                        Save
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="upcoming-events-panel">
                                        <span>
                                            <h1 className="header-font">Upcoming Events</h1>
                                        </span>
                                        <div className="upcoming-events-container">
                                            <p></p>
                                        </div>
                                    </div>
                                )}
                    </section>
                </aside>

                <div className="edge-tabs">
                    <button
                        className="edge-tab edge-tab-notes"
                        type="button"
                        onClick={() => setNotesOpen(true)}
                    >
                        Notes
                    </button>
                    <button
                        className="edge-tab edge-tab-upcoming"
                        type="button"
                        onClick={() => setUpcomingOpen(true)}
                    >
                        Upcoming
                    </button>
                </div>
            </div>
            {customizing && isDesktop && (
                <div className="layout-toolbar">
                    <span className="layout-toolbar-hint">Drag the lines to resize</span>
                    <button
                        type="button"
                        onClick={() =>
                            setLayout((previous) => ({
                                ...previous,
                                sidebarLeft: !previous.sidebarLeft,
                            }))
                        }
                    >
                        ⇄ Sidebar side
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            setLayout((previous) => ({
                                ...previous,
                                swapPanels: !previous.swapPanels,
                            }))
                        }
                    >
                        ⇅ Swap panels
                    </button>
                    <button type="button" onClick={() => setLayout(DEFAULT_LAYOUT)}>
                        Reset
                    </button>
                    <button
                        type="button"
                        className="layout-done"
                        onClick={() => setCustomizing(false)}
                    >
                        ✔ Done
                    </button>
                </div>
            )}
            {isDesktop && !stickiesHidden && (
                <div className="sticky-layer">
                    {stickies.map((note) => {
                        const size = STICKY_SIZES[note.size] || STICKY_SIZES.m;
                        const definition = STICKY_SHAPES[note.shape] || STICKY_SHAPES.square;
                        const width = size.width;
                        const height = Math.round(width * definition.ratio);
                        const isEditing = editingSticky && editingSticky.id === note.id;

                        return (
                            <div
                                key={note.id}
                                className={`sticky-note ${isEditing ? "is-editing" : ""}`}
                                style={{
                                    width,
                                    height,
                                    // never leaves the screen, even on a smaller window
                                    left: `min(${note.x}vw, calc(100vw - ${width}px))`,
                                    top: `min(${note.y}vh, calc(100vh - ${height}px))`,
                                    zIndex: note.z,
                                    transform: `rotate(${note.tilt}deg)`,
                                    "--sticky-font": `${size.font}px`,
                                }}
                                onPointerDown={(e) => handleStickyPointerDown(e, note)}
                                onPointerMove={(e) => handleStickyPointerMove(e, note)}
                                onPointerUp={(e) => handleStickyPointerUp(e, note)}
                                onPointerCancel={() => {
                                    stickyDragRef.current = null;
                                }}
                            >
                                <svg
                                    className="sticky-shape"
                                    viewBox="0 0 100 100"
                                    preserveAspectRatio="none"
                                    aria-hidden="true"
                                >
                                    <g fill={STICKY_COLORS[note.color] || STICKY_COLORS.yellow}>
                                        {definition.shape}
                                    </g>
                                </svg>

                                <div className="sticky-text" style={{ inset: definition.inset }}>
                                    {isEditing ? (
                                        <textarea
                                            className="sticky-input"
                                            autoFocus
                                            rows={1}
                                            maxLength={STICKY_MAX_CHARS}
                                            value={editingSticky.text}
                                            placeholder="Write something..."
                                            ref={(element) => {
                                                // grows with the text, so it stays centered
                                                if (element) {
                                                    element.style.height = "auto";
                                                    element.style.height = `${element.scrollHeight}px`;
                                                }
                                            }}
                                            onFocus={(e) =>
                                                e.target.setSelectionRange(
                                                    e.target.value.length,
                                                    e.target.value.length
                                                )
                                            }
                                            onChange={(e) =>
                                                setEditingSticky({ id: note.id, text: e.target.value })
                                            }
                                            onKeyDown={(e) => {
                                                if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
                                                    e.preventDefault();
                                                    e.target.blur();
                                                }
                                            }}
                                            onBlur={finishStickyEdit}
                                        />
                                    ) : (
                                        <span>{note.text}</span>
                                    )}
                                </div>

                                <button
                                    type="button"
                                    className="sticky-delete"
                                    aria-label="Delete sticky note"
                                    title="Delete"
                                    onClick={() => deleteSticky(note.id)}
                                >
                                    ×
                                </button>
                            </div>
                        );
                    })}
                </div>
            )}
            {dragGhost &&
                dragRef.current &&
                createPortal(
                    <div
                        className="drag-ghost"
                        style={{
                            width: dragRef.current.width,
                            height: dragRef.current.height,
                        }}
                        ref={(element) => {
                            ghostRef.current = element;
                            dragApi.current.positionGhost();
                        }}
                    >
                        <div
                            className={`drag-ghost-inner ${
                                dragGhost.item.type === "event" ? "event-block" : "task-block"
                            }`}
                        >
                            <span className="item-name">{dragGhost.item.name}</span>
                            <span className="item-time">
                                {formatTime(dragView ? dragView.start : dragGhost.item.start)}
                                {" - "}
                                {formatTime(dragView ? dragView.end : dragGhost.item.end)}
                            </span>
                        </div>
                    </div>,
                    document.body
                )}
            {addingType && selectedCell && (
                <div className="modal-overlay">
                    <div className="task-modal">
                        <div className="modal-heading">
                            <div>
                                <span className="modal-eyebrow">
                                    NEW {addingType === "task" ? "TASK" : "EVENT"}
                                </span>

                                <h2>
                                    {addingType === "task"
                                        ? "Add Task"
                                        : "Add Event"}
                                </h2>
                            </div>

                            <button
                                className="modal-close"
                                onClick ={() => setSelectedCell(null)}
                            >
                                ×
                            </button>
                        </div>

                        <label className="form-label">
                            Name
                            <input
                                autoFocus
                                value={
                                    addingType === "task"
                                        ? taskName
                                        : eventName
                                }
                                onChange={(event) => {
                                    if (addingType === "task") {
                                        setTaskName(event.target.value);
                                    } else {
                                        setEventName(event.target.value);
                                    }
                                }}
                                placeholder={
                                    addingType === "task"
                                        ? "What do you need to do?"
                                        : "What is the event?"
                                }
                            />
                        </label>

                        <div className="form-row">
                            <label className="form-label">
                                Start time
                                <input
                                    type="time"
                                    value={startTime}
                                    onChange={(event) =>
                                        setStartTime(event.target.value)
                                    }
                                />
                            </label>

                            <label className="form-label">
                                End time
                                <input
                                    type="time"
                                    value={endTime}
                                    onChange={(event) =>
                                        setEndTime(event.target.value)
                                    }
                                />
                            </label>
                        </div>

                        <div className="selected-day">
                            <span>Day</span>
                            <strong>{selectedCell.day}</strong>
                        </div>

                        <div className="modal-actions">
                            <button
                                className="cancel-mode-button"
                                onClick ={() => setSelectedCell(null)}
                            >
                                Cancel
                            </button>
                            <button
                                className={
                                    addingType === "event"
                                        ? "event-button"
                                        : "task-button"
                                }
                                onClick={saveItem}
                            >
                                Save {addingType === "task" ? "Task" : "Event"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}