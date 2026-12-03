// Shared SQLite API. The Deno server and integration tests use this same handler.
import { DatabaseSync } from "node:sqlite";
import { createAuth, readJSON, RequestError } from "./auth.js";
// Open SQLite and create the reminders table if it does not exist.
export function createReminderAPI(databasePath = "reminders.db") {
    const db = new DatabaseSync(databasePath);
    db.exec(`CREATE TABLE IF NOT EXISTS reminders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL, notes TEXT DEFAULT '', date TEXT NOT NULL,
        time TEXT NOT NULL, priority TEXT DEFAULT 'Medium',
        category TEXT DEFAULT 'Personal', completed INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP, snooze_until INTEGER,
        revision INTEGER NOT NULL DEFAULT 1
    )`);
    // Upgrade the original database without deleting existing reminders.
    if (!db.prepare("PRAGMA table_info(reminders)").all().some(c => c.name === "snooze_until")) {
        db.exec("ALTER TABLE reminders ADD COLUMN snooze_until INTEGER");
    }
    if (!db.prepare("PRAGMA table_info(reminders)").all().some(c => c.name === "revision")) {
        db.exec("ALTER TABLE reminders ADD COLUMN revision INTEGER NOT NULL DEFAULT 1");
    }
    // Connect account authentication to the reminder API.
    const auth = createAuth(db);
    const json = (data, status = 200) => Response.json(data, {
        status, headers: { "Cache-Control": "no-store" }
    });
    const error = (message, status = 400) => json({ error: message }, status);
    // Check the reminder title, date, time, notes, priority and category.
    function valid(r) {
        if (!r || typeof r.title !== "string" || !r.title.trim() || r.title.length > 200 ||
            typeof r.date !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(r.date) ||
            typeof r.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time))
            return false;
        const day = new Date(`${r.date}T00:00:00Z`);
        return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === r.date &&
            (r.notes == null || (typeof r.notes === "string" && r.notes.length <= 10000)) &&
            ["High", "Medium", "Low"].includes(r.priority ?? "Medium") &&
            (r.category == null || (typeof r.category === "string" && !!r.category.trim() && r.category.length <= 80));
    }
    // Reject changes based on an old version of a reminder.
    function checkRevision(revision, current) {
        if (revision === undefined)
            return null; // Compatibility with older clients.
        if (!Number.isSafeInteger(revision) || revision < 1)
            return error("Invalid reminder revision.");
        return revision === current.revision ? null : error("Reminder has changed. Reload and try again.", 409);
    }
    // Handle API requests and leave normal webpage requests to the file server.
    async function handle(req) {
        const url = new URL(req.url), path = url.pathname;
        if (!path.startsWith("/api/"))
            return null;
        try {
            if (path.startsWith("/api/auth/"))
                return await auth.handle(req, path);
            if (path !== "/api/reminders" && !path.startsWith("/api/reminders/"))
                return error("Not found.", 404);
            const user = auth.user(req);
            if (!user || (req.headers.has("x-reminder-user") && req.headers.get("x-reminder-user") !== String(user.id)))
                return error("Please sign in again.", 401);
            if (req.method !== "GET" && !auth.sameOrigin(req))
                return error("Request origin not allowed.", 403);
            // Limit every reminder lookup and update to the signed-in owner.
            const owner = user.id;
            const get = id => db.prepare("SELECT * FROM reminders WHERE id = ? AND user_id = ?").get(id, owner);
            const stillAuthorized = () => auth.user(req)?.id === owner;
            // List the current user's reminders or create a new one.
            if (path === "/api/reminders") {
                if (req.method === "GET")
                    return json(db.prepare("SELECT * FROM reminders WHERE user_id = ? ORDER BY date, time, id").all(owner));
                if (req.method === "POST") {
                    const r = await readJSON(req, 64 * 1024);
                    if (!stillAuthorized())
                        return error("Please sign in again.", 401);
                    if (!valid(r))
                        return error("Please provide a valid title, date, time, priority and category.");
                    const result = db.prepare(`INSERT INTO reminders (title, notes, date, time, priority, category, user_id)
                        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(r.title.trim(), r.notes ?? "", r.date, r.time, r.priority ?? "Medium", r.category?.trim() ?? "Personal", owner);
                    return json(get(Number(result.lastInsertRowid)), 201);
                }
                return error("Method not allowed.", 405);
            }
            const match = path.match(/^\/api\/reminders\/(\d+)(?:\/(alarm))?$/);
            if (!match)
                return error("Not found.", 404);
            const id = Number(match[1]);
            if (!Number.isSafeInteger(id))
                return error("Not found.", 404);
            // Handle snooze and dismiss requests for a single reminder.
            if (match[2]) {
                if (req.method !== "PATCH")
                    return error("Method not allowed.", 405);
                const r = await readJSON(req, 64 * 1024);
                if (!stillAuthorized())
                    return error("Please sign in again.", 401);
                if (!["dismiss", "snooze"].includes(r?.action))
                    return error("Invalid alarm action.");
                const current = get(id);
                if (!current)
                    return error("Reminder not found.", 404);
                const conflict = checkRevision(r.revision, current);
                if (conflict)
                    return conflict;
                // Reject an alarm action if another tab already changed the reminder.
                if (current.completed || r.date !== current.date || r.time !== current.time ||
                    r.snooze_until !== current.snooze_until)
                    return error("Reminder has changed. Reload and try again.", 409);
                if (r.action === "dismiss") {
                    db.prepare("UPDATE reminders SET completed = 1, snooze_until = NULL, revision = revision + 1 WHERE id = ? AND user_id = ?").run(id, owner);
                }
                else {
                    db.prepare("UPDATE reminders SET snooze_until = ?, revision = revision + 1 WHERE id = ? AND user_id = ?").run(Date.now() + 5 * 60 * 1000, id, owner);
                }
                return json(get(id));
            }
            // Save edits and reset the alarm unless the reminder stays completed.
            if (req.method === "PUT") {
                const r = await readJSON(req, 64 * 1024);
                if (!stillAuthorized())
                    return error("Please sign in again.", 401);
                const current = get(id);
                if (!current)
                    return error("Reminder not found.", 404);
                if (!valid(r))
                    return error("Please provide a valid title, date, time, priority and category.");
                const conflict = checkRevision(r.revision, current);
                if (conflict)
                    return conflict;
                // Editing makes a reminder active again unless it is explicitly marked completed.
                db.prepare(`UPDATE reminders SET title = ?, notes = ?, date = ?, time = ?,
                    priority = ?, category = ?, completed = ?, snooze_until = NULL, revision = revision + 1 WHERE id = ? AND user_id = ?`)
                    .run(r.title.trim(), r.notes ?? "", r.date, r.time, r.priority ?? "Medium", r.category?.trim() ?? "Personal", r.completed === true || r.completed === 1 ? 1 : 0, id, owner);
                return json(get(id));
            }
            // Delete only the selected reminder owned by this user.
            if (req.method === "DELETE") {
                const current = get(id);
                if (!current)
                    return error("Reminder not found.", 404);
                const revision = url.searchParams.get('revision');
                const conflict = checkRevision(revision === null ? undefined : /^\d+$/.test(revision) ? Number(revision) : NaN, current);
                if (conflict)
                    return conflict;
                const result = db.prepare("DELETE FROM reminders WHERE id = ? AND user_id = ?").run(id, owner);
                return result.changes ? json({ success: true }) : error("Reminder not found.", 404);
            }
            return error("Method not allowed.", 405);
            // Return a clear error if the request cannot be processed.
        }
        catch (e) {
            if (e instanceof RequestError)
                return error(e.message, e.status);
            if (e instanceof SyntaxError)
                return error("Invalid JSON.");
            console.error(e);
            return error("Server could not process the reminder.", 500);
        }
    }
    return { handle, close: () => db.close() };
}
