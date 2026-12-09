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
    yellow: "#fdf0a4",
    pink: "#f9ccdc",
    green: "#cfeed2",
    lavender: "#ddd4f3",
    blue: "#d0e4f7",
    orange: "#fbdbb8",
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
        scale: 1.15,
        inset: "11% 10%",
        curl: true, // only this shape has a corner that can lift
        shape: <rect x="1" y="1" width="98" height="98" rx="1.5" />,
    },
    rounded: {
        label: "Rounded",
        ratio: 1,
        scale: 1.15,
        inset: "13% 12%",
        shape: <rect x="1" y="1" width="98" height="98" rx="9" />,
    },
    oval: {
        label: "Oval",
        ratio: 0.72,
        scale: 1.15,
        inset: "17% 15%",
        shape: <ellipse cx="50" cy="50" rx="49" ry="49" />,
    },
    circle: {
        label: "Circle",
        ratio: 1,
        scale: 1.15,
        inset: "17% 17%",
        shape: <circle cx="50" cy="50" r="49" />,
    },
    heart: {
        label: "Heart",
        ratio: 0.92,
        scale: 1.3, // the heart now fills its box, so it needs less of a boost
        inset: "20% 19% 30% 19%",
        shape: (
            <path transform="matrix(1.065 0 0 1.1395 -3.26 -5.84)" d="M50 92 C 20 68 4 50 4 30 C 4 16 15 6 28 6 C 38 6 46 11 50 19 C 54 11 62 6 72 6 C 85 6 96 16 96 30 C 96 50 80 68 50 92 Z" />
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

// width of a note in px: the chosen size, times a small boost per shape
function stickyWidth(sizeKey, shapeKey) {
    const size = STICKY_SIZES[sizeKey] || STICKY_SIZES.m;
    const definition = STICKY_SHAPES[shapeKey] || STICKY_SHAPES.square;

    return Math.round(size.width * (definition.scale || 1));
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

// ---------------- paper look (shared by the page stickies and the board) ----------------
// A tiny noise tile for the paper grain. It is an image, so the browser draws it once
// and reuses it - no per-note SVG filter that would be recalculated while dragging.
const PAPER_GRAIN = `data:image/svg+xml;utf8,${encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'>" +
        "<filter id='n' x='0' y='0' width='100%' height='100%'>" +
        "<feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/>" +
        "<feColorMatrix values='0 0 0 0 0.35  0 0 0 0 0.30  0 0 0 0 0.20  1.3 0 0 0 -0.5'/>" +
        "</filter><rect width='120' height='120' filter='url(#n)'/></svg>"
)}`;

// Defined ONCE for the whole page. The notes only reference these by id,
// so there are no duplicate ids and nothing to rebuild per note.
function PaperDefs() {
    return (
        <svg
            width="0"
            height="0"
            style={{ position: "absolute" }}
            aria-hidden="true"
            focusable="false"
        >
            <defs>
                <linearGradient id="paper-sheen-a" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#fff" stopOpacity="0.34" />
                    <stop offset="0.55" stopColor="#fff" stopOpacity="0" />
                    <stop offset="1" stopColor="#000" stopOpacity="0.07" />
                </linearGradient>
                <linearGradient id="paper-sheen-b" x1="1" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#fff" stopOpacity="0.34" />
                    <stop offset="0.55" stopColor="#fff" stopOpacity="0" />
                    <stop offset="1" stopColor="#000" stopOpacity="0.07" />
                </linearGradient>
                <radialGradient id="paper-edge" cx="0.5" cy="0.5" r="0.72">
                    <stop offset="0.68" stopColor="#000" stopOpacity="0" />
                    <stop offset="1" stopColor="#000" stopOpacity="0.1" />
                </radialGradient>
                <linearGradient id="paper-fold" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0.5" stopColor="#000" stopOpacity="0.16" />
                    <stop offset="0.62" stopColor="#fff" stopOpacity="0.38" />
                    <stop offset="1" stopColor="#fff" stopOpacity="0.1" />
                </linearGradient>
                <pattern id="paper-grain" patternUnits="userSpaceOnUse" width="40" height="40">
                    <image href={PAPER_GRAIN} width="40" height="40" />
                </pattern>
            </defs>
        </svg>
    );
}

// same id -> same look, every time (a note never "changes its mind" on a re-render)
function seedOf(id) {
    let hash = 2166136261;
    const text = String(id);

    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }

    return hash >>> 0;
}

// every sheet of paper is a tiny bit different from the next one
function shiftColor(hex, seed) {
    const value = parseInt(hex.slice(1), 16);
    const shift = (step) => ((seed >>> step) % 7) - 3;
    const channel = (part, delta) => Math.max(0, Math.min(255, part + delta));

    return `rgb(${channel((value >> 16) & 255, shift(0))}, ${channel(
        (value >> 8) & 255,
        shift(3)
    )}, ${channel(value & 255, shift(6))})`;
}

// the paper itself: colour, light, soft edge, grain and (square only) a lifted corner.
// The shape from STICKY_SHAPES is reused for every layer, so they always line up.
function StickyPaper({ shapeKey, color, seed }) {
    const definition = STICKY_SHAPES[shapeKey] || STICKY_SHAPES.square;
    const hash = seedOf(seed);
    const base = shiftColor(STICKY_COLORS[color] || STICKY_COLORS.yellow, hash);

    return (
        <svg
            className="sticky-shape"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
        >
            <g fill={base}>{definition.shape}</g>
            <g fill={hash % 2 ? "url(#paper-sheen-a)" : "url(#paper-sheen-b)"}>
                {definition.shape}
            </g>
            <g fill="url(#paper-edge)">{definition.shape}</g>
            <g fill="url(#paper-grain)" opacity="0.55">
                {definition.shape}
            </g>
            {definition.curl && <path d="M99 85 L85 99 L99 99 Z" fill="url(#paper-fold)" />}
        </svg>
    );
}

// everything that is INSIDE a note: paper, (pin), text / textarea, delete button.
// The parent decides where the note is and what happens when you press it.
function StickyFace({ note, isEditing, draftText, onDraftChange, onFinish, onDelete, onResize, pinned }) {
    const size = STICKY_SIZES[note.size] || STICKY_SIZES.m;
    const definition = STICKY_SHAPES[note.shape] || STICKY_SHAPES.square;

    return (
        <div
            className="sticky-body"
            style={{
                transform: `rotate(${note.tilt || 0}deg)`,
                "--sticky-font": `${size.font}px`,
            }}
        >
            <StickyPaper shapeKey={note.shape} color={note.color} seed={note.id} />

            {pinned && (
                <span
                    className="board-pin"
                    style={{ "--pin": PIN_COLORS[seedOf(note.id) % PIN_COLORS.length] }}
                />
            )}

            <div className="sticky-text" style={{ inset: definition.inset }}>
                {isEditing ? (
                    <textarea
                        className="sticky-input"
                        autoFocus
                        rows={1}
                        maxLength={STICKY_MAX_CHARS}
                        value={draftText}
                        placeholder="Write something..."
                        ref={(element) => {
                            // grows with the text, so it stays centered
                            if (element) {
                                element.style.height = "auto";
                                element.style.height = `${element.scrollHeight}px`;
                            }
                        }}
                        onFocus={(e) =>
                            e.target.setSelectionRange(e.target.value.length, e.target.value.length)
                        }
                        onChange={(e) => onDraftChange(e.target.value)}
                        onKeyDown={(e) => {
                            if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
                                e.preventDefault();
                                e.target.blur();
                            }
                        }}
                        onBlur={onFinish}
                    />
                ) : (
                    <span>{note.text}</span>
                )}
            </div>

            {onResize && (
                <button
                    type="button"
                    className="photo-size"
                    title="Change size"
                    aria-label="Change note size"
                    onClick={onResize}
                >
                    ⤢
                </button>
            )}

            <button
                type="button"
                className="sticky-delete"
                aria-label="Delete sticky note"
                title="Delete"
                onClick={onDelete}
            >
                ×
            </button>
        </div>
    );
}

// ---------------- private board (the back side of the table) ----------------
const BOARD_MAX = 40;            // items on the board
const BOARD_PHOTO_MAX = 10;      // photos on the board
const BOARD_BUCKET = "board-images";
const BOARD_PHOTO_SIZES = { s: 150, m: 210, l: 290 }; // width in px
const BOARD_PHOTO_RATIO = 1.2;   // height / width (polaroid)
const PIN_COLORS = ["#e5484d", "#3e8ef7", "#f5b73b", "#3fb97a", "#a06cf0"];

function mapBoardItem(row, url) {
    return {
        id: row.id,
        kind: row.kind,
        text: row.text || "",
        color: row.color,
        shape: row.shape,
        size: row.size,
        x: row.x,
        y: row.y,
        z: row.z,
        tilt: row.tilt,
        path: row.image_path,
        url: url || null,
    };
}

function boardDims(item) {
    if (item.kind === "photo") {
        const width = BOARD_PHOTO_SIZES[item.size] || BOARD_PHOTO_SIZES.m;
        return { width, height: Math.round(width * BOARD_PHOTO_RATIO) };
    }

    const width = stickyWidth(item.size, item.shape);
    const definition = STICKY_SHAPES[item.shape] || STICKY_SHAPES.square;
    return { width, height: Math.round(width * definition.ratio) };
}

// photos from a phone are huge: shrink them in the browser before uploading
async function resizeImage(file, maxSide = 1200) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");

    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    if (bitmap.close) {
        bitmap.close();
    }

    return new Promise((resolve, reject) => {
        canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error("Could not read the image"))),
            "image/jpeg",
            0.85
        );
    });
}

function PrivateBoard({ supabase, userId, open, onClose }) {
    const [items, setItems] = useState([]);
    const [menuOpen, setMenuOpen] = useState(false);
    const [draft, setDraft] = useState({ shape: "square", color: "yellow", size: "m" });
    const [editing, setEditing] = useState(null); // { id, text }
    const [draggingId, setDraggingId] = useState(null);
    const [uploading, setUploading] = useState(false);
    const [notice, setNotice] = useState("");
    const loadedRef = useRef(false);
    const surfaceRef = useRef(null);
    const dragRef = useRef(null);
    const menuRef = useRef(null);
    const fileRef = useRef(null);

    // load once, the first time the board is turned over
    useEffect(() => {
        if (!open || !userId || loadedRef.current) {
            return;
        }

        loadedRef.current = true;

        async function load() {
            const { data, error } = await supabase
                .from("board_items")
                .select("*")
                .eq("user_id", userId)
                .order("created_at", { ascending: true });

            if (error) {
                console.error("Greška pri učitavanju table:", error.message);
                setNotice("Could not load the board");
                loadedRef.current = false;
                return;
            }

            // photos live in a private bucket: they are shown through temporary links
            const paths = data.filter((row) => row.image_path).map((row) => row.image_path);
            const urls = {};

            if (paths.length > 0) {
                const { data: signed } = await supabase.storage
                    .from(BOARD_BUCKET)
                    .createSignedUrls(paths, 60 * 60 * 24);

                (signed || []).forEach((entry) => {
                    if (entry.signedUrl) {
                        urls[entry.path] = entry.signedUrl;
                    }
                });
            }

            setItems(data.map((row) => mapBoardItem(row, urls[row.image_path])));
        }

        load();
    }, [open, userId]);

    // close the "new note" menu when clicking elsewhere
    useEffect(() => {
        function handleOutside(event) {
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                setMenuOpen(false);
            }
        }

        document.addEventListener("pointerdown", handleOutside);
        return () => document.removeEventListener("pointerdown", handleOutside);
    }, []);

    // leaving the board: stop typing, close the menu
    useEffect(() => {
        if (!open) {
            setMenuOpen(false);
        }
    }, [open]);

    async function saveFields(id, fields) {
        const { error } = await supabase
            .from("board_items")
            .update(fields)
            .eq("id", id)
            .eq("user_id", userId);

        if (error) {
            console.error("Greška pri čuvanju table:", error.message);
        }
    }

    const topZ = () => items.reduce((highest, item) => Math.max(highest, item.z), 0);

    async function addNote() {
        if (!userId || items.length >= BOARD_MAX) {
            return;
        }

        const { data, error } = await supabase
            .from("board_items")
            .insert({
                user_id: userId,
                kind: "note",
                text: "",
                color: draft.color,
                shape: draft.shape,
                size: draft.size,
                x: 30 + Math.round(Math.random() * 25),
                y: 20 + Math.round(Math.random() * 25),
                z: topZ() + 1,
                tilt: Math.round((Math.random() * 6 - 3) * 2) / 2,
            })
            .select()
            .single();

        if (error) {
            console.error("Greška pri pravljenju beleške na tabli:", error.message);
            setNotice("Could not save - is the board table created?");
            return;
        }

        setItems((previous) => [...previous, mapBoardItem(data, null)]);
        setEditing({ id: data.id, text: "" });
        setMenuOpen(false);
    }

    async function addPhoto(file) {
        if (!file || !userId || uploading) {
            return;
        }

        if (!file.type.startsWith("image/")) {
            setNotice("That file is not a picture");
            return;
        }

        if (file.size > 20 * 1024 * 1024) {
            setNotice("Picture is too big (max 20 MB)");
            return;
        }

        if (items.length >= BOARD_MAX || items.filter((item) => item.kind === "photo").length >= BOARD_PHOTO_MAX) {
            setNotice(`The board holds up to ${BOARD_PHOTO_MAX} pictures`);
            return;
        }

        setUploading(true);
        setNotice("");

        let path = null;

        try {
            const blob = await resizeImage(file);
            path = `${userId}/${crypto.randomUUID()}.jpg`;

            const { error: uploadError } = await supabase.storage
                .from(BOARD_BUCKET)
                .upload(path, blob, { contentType: "image/jpeg" });

            if (uploadError) {
                throw uploadError;
            }

            const { data, error } = await supabase
                .from("board_items")
                .insert({
                    user_id: userId,
                    kind: "photo",
                    text: "",
                    size: "m",
                    x: 25 + Math.round(Math.random() * 30),
                    y: 12 + Math.round(Math.random() * 20),
                    z: topZ() + 1,
                    tilt: Math.round((Math.random() * 8 - 4) * 2) / 2,
                    image_path: path,
                })
                .select()
                .single();

            if (error) {
                throw error;
            }

            const { data: signed } = await supabase.storage
                .from(BOARD_BUCKET)
                .createSignedUrl(path, 60 * 60 * 24);

            setItems((previous) => [
                ...previous,
                mapBoardItem(data, signed ? signed.signedUrl : null),
            ]);
        } catch (error) {
            console.error("Greška pri dodavanju slike:", error.message || error);
            setNotice("Could not add the picture - is the board storage set up?");

            if (path) {
                // do not leave a file behind that no item points to
                await supabase.storage.from(BOARD_BUCKET).remove([path]);
            }
        }

        setUploading(false);
    }

    async function deleteItem(item) {
        const { error } = await supabase
            .from("board_items")
            .delete()
            .eq("id", item.id)
            .eq("user_id", userId);

        if (error) {
            console.error("Greška pri brisanju sa table:", error.message);
            return;
        }

        if (item.path) {
            await supabase.storage.from(BOARD_BUCKET).remove([item.path]);
        }

        setItems((previous) => previous.filter((entry) => entry.id !== item.id));

        if (editing && editing.id === item.id) {
            setEditing(null);
        }
    }

    async function finishEdit() {
        const current = editing;

        if (!current) {
            return;
        }

        setEditing(null);

        const text = current.text.trim();
        const item = items.find((entry) => entry.id === current.id);

        if (!item) {
            return;
        }

        if (!text) {
            await deleteItem(item);
            return;
        }

        setItems((previous) =>
            previous.map((entry) => (entry.id === current.id ? { ...entry, text } : entry))
        );
        await saveFields(current.id, { text });
    }

    function cyclePhotoSize(item) {
        const order = ["s", "m", "l"];
        const next = order[(order.indexOf(item.size) + 1) % order.length];

        setItems((previous) =>
            previous.map((entry) => (entry.id === item.id ? { ...entry, size: next } : entry))
        );
        saveFields(item.id, { size: next });
    }

    // press = bring to front, move = drag, release without moving = edit (notes only)
    function handlePointerDown(e, item) {
        if (
            e.button > 0 ||
            (editing && editing.id === item.id) ||
            e.target.closest(".sticky-delete, .photo-size")
        ) {
            return;
        }

        e.currentTarget.setPointerCapture(e.pointerId);

        const highest = topZ();
        const newZ = item.z >= highest ? item.z : highest + 1;

        dragRef.current = {
            id: item.id,
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            itemX: item.x,
            itemY: item.y,
            moved: false,
            zChanged: newZ !== item.z,
        };

        if (newZ !== item.z) {
            setItems((previous) =>
                previous.map((entry) => (entry.id === item.id ? { ...entry, z: newZ } : entry))
            );
        }
    }

    function handlePointerMove(e, item) {
        const drag = dragRef.current;

        if (!drag || drag.id !== item.id || e.pointerId !== drag.pointerId || !surfaceRef.current) {
            return;
        }

        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;

        if (!drag.moved && Math.hypot(dx, dy) < 5) {
            return;
        }

        if (!drag.moved) {
            drag.moved = true;
            setDraggingId(item.id);
        }

        // positions are percentages of the board, so they survive other window sizes
        const rect = surfaceRef.current.getBoundingClientRect();
        const { width, height } = boardDims(item);
        const maxX = Math.max(0, 100 - (width / rect.width) * 100);
        const maxY = Math.max(0, 100 - (height / rect.height) * 100);
        const x = Math.min(maxX, Math.max(0, drag.itemX + (dx / rect.width) * 100));
        const y = Math.min(maxY, Math.max(0, drag.itemY + (dy / rect.height) * 100));

        setItems((previous) =>
            previous.map((entry) =>
                entry.id === item.id
                    ? { ...entry, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }
                    : entry
            )
        );
    }

    function handlePointerUp(e, item) {
        const drag = dragRef.current;

        if (!drag || drag.id !== item.id || e.pointerId !== drag.pointerId) {
            return;
        }

        dragRef.current = null;
        setDraggingId(null);

        const current = items.find((entry) => entry.id === item.id);

        if (!current) {
            return;
        }

        if (!drag.moved) {
            if (current.kind === "note") {
                setEditing({ id: current.id, text: current.text });
            }

            if (drag.zChanged) {
                saveFields(current.id, { z: current.z });
            }

            return;
        }

        saveFields(current.id, { x: current.x, y: current.y, z: current.z });
    }

    return (
        <div className="board">
            <div className="board-toolbar">
                <div className="board-title">Private board</div>

                {notice && <span className="board-notice">{notice}</span>}

                <div className="board-actions">
                    <div className="sticky-menu-wrap" ref={menuRef}>
                        <button
                            className={`customize-button ${menuOpen ? "is-active" : ""}`}
                            type="button"
                            onClick={() => setMenuOpen((value) => !value)}
                        >
                            <span className="customize-icon">📝</span>
                            <span className="customize-label">Note</span>
                        </button>

                        {menuOpen && (
                            <div className="sticky-popover">
                                <div className="sticky-popover-title">New note</div>

                                <div className="sticky-pick-row">
                                    {Object.entries(STICKY_SHAPES).map(([key, definition]) => (
                                        <button
                                            key={key}
                                            type="button"
                                            title={definition.label}
                                            className={`sticky-pick ${
                                                draft.shape === key ? "is-selected" : ""
                                            }`}
                                            onClick={() =>
                                                setDraft((previous) => ({ ...previous, shape: key }))
                                            }
                                        >
                                            <StickyShapeIcon
                                                shapeKey={key}
                                                color={STICKY_COLORS[draft.color]}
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
                                                draft.color === key ? "is-selected" : ""
                                            }`}
                                            style={{ background: color }}
                                            onClick={() =>
                                                setDraft((previous) => ({ ...previous, color: key }))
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
                                                draft.size === key ? "is-selected" : ""
                                            }`}
                                            onClick={() =>
                                                setDraft((previous) => ({ ...previous, size: key }))
                                            }
                                        >
                                            {key.toUpperCase()}
                                        </button>
                                    ))}
                                </div>

                                <button
                                    type="button"
                                    className="sticky-add"
                                    disabled={items.length >= BOARD_MAX}
                                    onClick={addNote}
                                >
                                    Pin note
                                </button>

                                <div className="sticky-popover-foot">
                                    <span>
                                        {items.length}/{BOARD_MAX}
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>

                    <button
                        className="customize-button"
                        type="button"
                        disabled={uploading}
                        onClick={() => fileRef.current && fileRef.current.click()}
                    >
                        <span className="customize-icon">🖼</span>
                        <span className="customize-label">{uploading ? "Uploading..." : "Picture"}</span>
                    </button>
                    <input
                        ref={fileRef}
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(e) => {
                            addPhoto(e.target.files && e.target.files[0]);
                            e.target.value = "";
                        }}
                    />

                    <button className="customize-button" type="button" onClick={onClose}>
                        <span className="customize-icon">↩</span>
                        <span className="customize-label">Planner</span>
                    </button>
                </div>
            </div>

            <div className="board-frame">
                <div
                    className="board-surface"
                    ref={surfaceRef}
                    onDoubleClick={(e) => {
                        // double-click on the bare cork: turn the table back
                        if (e.target === e.currentTarget) {
                            onClose();
                        }
                    }}
                >
                    {items.length === 0 && (
                        <div className="board-empty">
                            Pin notes and pictures here - your goals, plans, a dream car...
                            <small>Double-click the cork to flip back</small>
                        </div>
                    )}

                    {items.map((item) => {
                        const { width, height } = boardDims(item);
                        const isPhoto = item.kind === "photo";
                        const isEditing = !isPhoto && editing && editing.id === item.id;

                        return (
                            <div
                                key={item.id}
                                className={`sticky-note board-item ${isPhoto ? "is-photo" : ""} ${
                                    isEditing ? "is-editing" : ""
                                } ${draggingId === item.id ? "is-dragging" : ""}`}
                                style={{
                                    width,
                                    height,
                                    left: `min(${item.x}%, calc(100% - ${width}px))`,
                                    top: `min(${item.y}%, calc(100% - ${height}px))`,
                                    zIndex: item.z,
                                }}
                                onPointerDown={(e) => handlePointerDown(e, item)}
                                onPointerMove={(e) => handlePointerMove(e, item)}
                                onPointerUp={(e) => handlePointerUp(e, item)}
                                onPointerCancel={() => {
                                    dragRef.current = null;
                                    setDraggingId(null);
                                }}
                            >
                                {isPhoto ? (
                                    <div
                                        className="sticky-body photo-body"
                                        style={{ transform: `rotate(${item.tilt || 0}deg)` }}
                                    >
                                        <div className="photo-frame">
                                            {item.url ? (
                                                <img src={item.url} alt="" draggable={false} />
                                            ) : (
                                                <div className="photo-missing">...</div>
                                            )}
                                        </div>
                                        <span
                                            className="board-pin"
                                            style={{
                                                "--pin": PIN_COLORS[seedOf(item.id) % PIN_COLORS.length],
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="photo-size"
                                            title="Change size"
                                            aria-label="Change picture size"
                                            onClick={() => cyclePhotoSize(item)}
                                        >
                                            ⤢
                                        </button>
                                        <button
                                            type="button"
                                            className="sticky-delete"
                                            aria-label="Remove picture"
                                            title="Remove"
                                            onClick={() => deleteItem(item)}
                                        >
                                            ×
                                        </button>
                                    </div>
                                ) : (
                                    <StickyFace
                                        note={item}
                                        pinned
                                        isEditing={isEditing}
                                        draftText={isEditing ? editing.text : ""}
                                        onDraftChange={(text) => setEditing({ id: item.id, text })}
                                        onFinish={finishEdit}
                                        onDelete={() => deleteItem(item)}
                                        onResize={() => cyclePhotoSize(item)}
                                    />
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

// ---------------- reminders (push notifications) ----------------
// minutes before the start; 0 = exactly at the start
const NOTIFY_OPTIONS = [
    [0, "At the start"],
    [5, "5 minutes before"],
    [10, "10 minutes before"],
    [15, "15 minutes before"],
    [30, "30 minutes before"],
    [60, "1 hour before"],
    [120, "2 hours before"],
    [1440, "1 day before"],
];

const PUSH_MESSAGES = {
    unsupported:
        "Notifications are not available here. On iPhone, add the planner to your home screen and open it from there.",
    noworker: "Notifications work in the published app, not while you run npm run dev.",
    nokey: "Notifications are not set up yet (the public key is missing).",
    denied: "Notifications are blocked. Allow them in your phone or browser settings.",
    error: "Could not turn notifications on. Try again.",
};

// the push key comes as text, the browser wants bytes
function urlBase64ToUint8Array(base64) {
    const padding = "=".repeat((4 - (base64.length % 4)) % 4);
    const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

// bell + "when" choice. Used in the add form and in the edit panel.
function NotifyControl({ on, minutes: before, hint, onToggle, onMinutes }) {
    return (
        <div className="notify-block">
            <div className="notify-row">
                <button
                    type="button"
                    className={`notify-bell ${on ? "is-on" : ""}`}
                    aria-pressed={on}
                    title={on ? "Reminder is on" : "Remind me"}
                    onClick={onToggle}
                >
                    {on ? "🔔" : "🔕"}
                </button>

                {on ? (
                    <select
                        className="notify-select"
                        aria-label="When to remind"
                        value={before}
                        onChange={(event) => onMinutes(Number(event.target.value))}
                    >
                        {NOTIFY_OPTIONS.map(([value, label]) => (
                            <option key={value} value={value}>
                                {label}
                            </option>
                        ))}
                    </select>
                ) : (
                    <span className="notify-off-text">No reminder</span>
                )}
            </div>

            {hint && <p className="notify-hint">{hint}</p>}
        </div>
    );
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
    const [notifyOn, setNotifyOn] = useState(false);     // bell in the add / edit form
    const [notifyMin, setNotifyMin] = useState(10);       // minutes before the start
    const [notifyHint, setNotifyHint] = useState("");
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
    const [draggingSticky, setDraggingSticky] = useState(null); // id while it is being moved

    // profile button (top right)
    const [userEmail, setUserEmail] = useState("");
    const [profileOpen, setProfileOpen] = useState(false);
    const profileRef = useRef(null);

    // private board (back side of the table)
    const [boardOpen, setBoardOpen] = useState(false);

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
            setUserEmail(user.email || "");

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
        setNotifyOn(false);
        setNotifyMin(10);
        setNotifyHint("");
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
        notify: notifyOn,
        notify_minutes: notifyMin,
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
        notify: notifyOn,
        notify_minutes: notifyMin,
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
                          notify: notifyOn,
                          notify_minutes: notifyMin,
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
            notify: notifyOn,
            notify_minutes: notifyMin,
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


    // close the profile menu when clicking anywhere else
    useEffect(() => {
        function handleOutside(event) {
            if (profileRef.current && !profileRef.current.contains(event.target)) {
                setProfileOpen(false);
            }
        }

        document.addEventListener("pointerdown", handleOutside);
        return () => document.removeEventListener("pointerdown", handleOutside);
    }, []);

    // ---------------- push notifications ----------------
    // asks for permission (must come from a tap), subscribes this device and saves the
    // subscription, so the server knows where to send the reminders
    async function ensurePush() {
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
            return "unsupported";
        }

        try {
            // the public key is handed out by the server (/api/vapid-key)
            const keyResponse = await fetch("/api/vapid-key");
            const { key: publicKey } = await keyResponse.json();

            if (!publicKey) {
                return "nokey";
            }

            const registration = await navigator.serviceWorker.getRegistration();

            if (!registration) {
                return "noworker";
            }

            let permission = Notification.permission;

            if (permission === "default") {
                permission = await Notification.requestPermission();
            }

            if (permission !== "granted") {
                return "denied";
            }

            const ready = await navigator.serviceWorker.ready;
            let subscription = await ready.pushManager.getSubscription();

            if (!subscription) {
                subscription = await ready.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(publicKey),
                });
            }

            const json = subscription.toJSON();

            const { error } = await supabase.from("push_subscriptions").upsert(
                {
                    user_id: userId,
                    endpoint: json.endpoint,
                    p256dh: json.keys.p256dh,
                    auth: json.keys.auth,
                    // reminders are calculated in YOUR clock time
                    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                },
                { onConflict: "endpoint" }
            );

            if (error) {
                console.error("Greška pri čuvanju pretplate:", error.message);
                return "error";
            }

            return "ok";
        } catch (error) {
            console.error("Greška pri notifikacijama:", error);
            return "error";
        }
    }

    // the bell in the form
    async function toggleNotify() {
        if (notifyOn) {
            setNotifyOn(false);
            setNotifyHint("");
            return;
        }

        setNotifyHint("");
        setNotifyOn(true);

        const result = await ensurePush();

        if (result !== "ok") {
            setNotifyOn(false);
            setNotifyHint(PUSH_MESSAGES[result] || PUSH_MESSAGES.error);
        }
    }

    // keep this device's subscription fresh (new time zone, same account on a new login)
    useEffect(() => {
        if (!userId || !("serviceWorker" in navigator) || typeof Notification === "undefined") {
            return;
        }

        if (Notification.permission !== "granted") {
            return;
        }

        navigator.serviceWorker.getRegistration().then(async (registration) => {
            if (!registration) {
                return;
            }

            const subscription = await registration.pushManager.getSubscription();

            if (!subscription) {
                return;
            }

            const json = subscription.toJSON();

            await supabase.from("push_subscriptions").upsert(
                {
                    user_id: userId,
                    endpoint: json.endpoint,
                    p256dh: json.keys.p256dh,
                    auth: json.keys.auth,
                    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                },
                { onConflict: "endpoint" }
            );
        });
    }, [userId]);

    async function handleLogout() {
        // this phone must stop getting this account's reminders
        try {
            const registration =
                "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : null;
            const subscription = registration ? await registration.pushManager.getSubscription() : null;

            if (subscription) {
                await supabase.from("push_subscriptions").delete().eq("endpoint", subscription.endpoint);
            }
        } catch (error) {
            // not important: logging out must always work
        }

        await supabase.auth.signOut();
        window.location.href = "/login";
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

    // the resize button: S -> M -> L -> S
    function cycleStickySize(note) {
        const order = ["s", "m", "l"];
        const next = order[(order.indexOf(note.size) + 1) % order.length];

        setStickies((previous) =>
            previous.map((item) => (item.id === note.id ? { ...item, size: next } : item))
        );
        saveStickyFields(note.id, { size: next });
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
            e.target.closest(".sticky-delete, .photo-size")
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

        if (!drag.moved) {
            setDraggingSticky(note.id);
        }

        drag.moved = true;

        // positions are percentages of the screen, so they survive other screen sizes
        const definition = STICKY_SHAPES[note.shape] || STICKY_SHAPES.square;
        const noteWidth = stickyWidth(note.size, note.shape);
        const maxX = Math.max(0, 100 - (noteWidth / window.innerWidth) * 100);
        const maxY = Math.max(
            0,
            100 - ((noteWidth * definition.ratio) / window.innerHeight) * 100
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
        setDraggingSticky(null);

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

    // ---------------- flip the table ----------------
    function closeBoard() {
        setBoardOpen(false);
    }

    // double-click on an empty spot of the table turns it over
    function handleTableDoubleClick(e) {
        if (!isDesktop || addingType || deleteSelect !== null || customizing) {
            return;
        }

        if (e.target.closest(".task-block, .event-block, .day-header, button, input, textarea, select, a")) {
            return;
        }

        if (!e.target.closest(".hour-cell, .hour-label, .day-body")) {
            return;
        }

        if (window.getSelection) {
            window.getSelection().removeAllRanges();
        }

        setBoardOpen(true);
    }

    // Esc turns it back (typing in a note uses Esc itself, so that one is skipped)
    useEffect(() => {
        if (!boardOpen) {
            return undefined;
        }

        function handleKey(event) {
            if (
                event.key === "Escape" &&
                !event.defaultPrevented &&
                !/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)
            ) {
                setBoardOpen(false);
            }
        }

        window.addEventListener("keydown", handleKey);
        return () => window.removeEventListener("keydown", handleKey);
    }, [boardOpen]);

    // phones have no board
    useEffect(() => {
        if (!isDesktop) {
            setBoardOpen(false);
        }
    }, [isDesktop]);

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

                    <button
                        className={`customize-button ${boardOpen ? "is-active" : ""}`}
                        type="button"
                        title="Flip the table: your private board"
                        onClick={() => setBoardOpen((open) => !open)}
                    >
                        <span className="customize-icon">🗒</span>
                        <span className="customize-label">Board</span>
                    </button>

                    <div className="profile-wrap" ref={profileRef}>
                        <button
                            className={`profile-button ${profileOpen ? "is-active" : ""}`}
                            type="button"
                            title="Profile"
                            aria-label="Profile"
                            onClick={() => setProfileOpen((open) => !open)}
                        >
                            {(userEmail.charAt(0) || "?").toUpperCase()}
                        </button>

                        {profileOpen && (
                            <div className="profile-popover">
                                <div className="profile-name">{userEmail.split("@")[0] || "Account"}</div>
                                <button
                                    className="profile-logout"
                                    type="button"
                                    onClick={handleLogout}
                                >
                                    Log out
                                </button>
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
                <div className={`flip-scene ${boardOpen ? "is-flipped" : ""}`}>
                <div className="flip-card">
                <div className="flip-face flip-front" aria-hidden={boardOpen}>
                <div
                    className="planner-scroll"
                    ref={scrollRef}
                    onDoubleClick={handleTableDoubleClick}
                >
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
                                                setNotifyOn(Boolean(item.notify));
                                                setNotifyMin(item.notify_minutes ?? 10);
                                                setNotifyHint("");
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
                </div>
                <div className="flip-face flip-back" aria-hidden={!boardOpen}>
                    <PrivateBoard
                        supabase={supabase}
                        userId={userId}
                        open={boardOpen}
                        onClose={closeBoard}
                    />
                </div>
                </div>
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

                                            <NotifyControl
                                                on={notifyOn}
                                                minutes={notifyMin}
                                                hint={notifyHint}
                                                onToggle={toggleNotify}
                                                onMinutes={setNotifyMin}
                                            />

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
                                                    className="edit-delete-button edit-delete-icon"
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
            <PaperDefs />
            {isDesktop && !stickiesHidden && (
                <div className={`sticky-layer ${boardOpen ? "is-away" : ""}`}>
                    {stickies.map((note) => {
                        const definition = STICKY_SHAPES[note.shape] || STICKY_SHAPES.square;
                        const width = stickyWidth(note.size, note.shape);
                        const height = Math.round(width * definition.ratio);
                        const isEditing = editingSticky && editingSticky.id === note.id;

                        return (
                            <div
                                key={note.id}
                                className={`sticky-note ${isEditing ? "is-editing" : ""} ${
                                    draggingSticky === note.id ? "is-dragging" : ""
                                }`}
                                style={{
                                    width,
                                    height,
                                    // never leaves the screen, even on a smaller window
                                    left: `min(${note.x}vw, calc(100vw - ${width}px))`,
                                    top: `min(${note.y}vh, calc(100vh - ${height}px))`,
                                    zIndex: note.z,
                                }}
                                onPointerDown={(e) => handleStickyPointerDown(e, note)}
                                onPointerMove={(e) => handleStickyPointerMove(e, note)}
                                onPointerUp={(e) => handleStickyPointerUp(e, note)}
                                onPointerCancel={() => {
                                    stickyDragRef.current = null;
                                    setDraggingSticky(null);
                                }}
                            >
                                <StickyFace
                                    note={note}
                                    isEditing={isEditing}
                                    draftText={isEditing ? editingSticky.text : ""}
                                    onDraftChange={(text) => setEditingSticky({ id: note.id, text })}
                                    onFinish={finishStickyEdit}
                                    onDelete={() => deleteSticky(note.id)}
                                    onResize={() => cycleStickySize(note)}
                                />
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

                        <NotifyControl
                            on={notifyOn}
                            minutes={notifyMin}
                            hint={notifyHint}
                            onToggle={toggleNotify}
                            onMinutes={setNotifyMin}
                        />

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