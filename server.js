import { DatabaseSync } from "node:sqlite";
import { serveDir } from "jsr:@std/http@1/file-server";

// Open (or create) the database file
const db = new DatabaseSync("reminders.db");

db.exec(`
    CREATE TABLE IF NOT EXISTS reminders (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        title      TEXT NOT NULL,
        notes      TEXT DEFAULT '',
        date       TEXT NOT NULL,
        time       TEXT NOT NULL,
        priority   TEXT DEFAULT 'Medium',
        category   TEXT DEFAULT 'Personal',
        completed  INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
`);

// Helper: send data back as JSON
function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status: status,
        headers: { "Content-Type": "application/json" },
    });
}

Deno.serve({ port: 3000 }, async (req) => {
    const url = new URL(req.url);
    const path = url.pathname;

    // GET all reminders
    if (path === "/api/reminders" && req.method === "GET") {
        const rows = db.prepare("SELECT * FROM reminders ORDER BY date, time").all();
        return json(rows);
    }

    // POST a new reminder
    if (path === "/api/reminders" && req.method === "POST") {
        const r = await req.json();

        if (!r.title || !r.date || !r.time) {
            return json({ error: "Title, date and time are required." }, 400);
        }

        const result = db
            .prepare(`INSERT INTO reminders (title, notes, date, time, priority, category)
                      VALUES (?, ?, ?, ?, ?, ?)`)
            .run(r.title, r.notes ?? "", r.date, r.time, r.priority ?? "Medium", r.category ?? "Personal");

        const saved = db
            .prepare("SELECT * FROM reminders WHERE id = ?")
            .get(Number(result.lastInsertRowid));
        return json(saved, 201);
    }

    // PUT (update) / DELETE a reminder by id
    const match = path.match(/^\/api\/reminders\/(\d+)$/);
    if (match) {
        const id = Number(match[1]);

        if (req.method === "PUT") {
            const r = await req.json();
            const result = db
                .prepare(`UPDATE reminders
                          SET title = ?, notes = ?, date = ?, time = ?, priority = ?, category = ?, completed = ?
                          WHERE id = ?`)
                .run(r.title, r.notes, r.date, r.time, r.priority, r.category, r.completed ? 1 : 0, id);

            if (result.changes === 0) return json({ error: "Reminder not found." }, 404);
            return json(db.prepare("SELECT * FROM reminders WHERE id = ?").get(id));
        }

        if (req.method === "DELETE") {
            const result = db.prepare("DELETE FROM reminders WHERE id = ?").run(id);
            if (result.changes === 0) return json({ error: "Reminder not found." }, 404);
            return json({ success: true });
        }
    }

    // Everything else: serve files from the public folder
    return serveDir(req, { fsRoot: "public" });
});

console.log("Reminder app running at http://localhost:3000");
