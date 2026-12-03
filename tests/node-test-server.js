// Run the real API on a separate temporary database for testing.
// Test-only adapter: same API and public files, independent test database.
import { createServer } from "node:http";
import { closeSync, openSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createReminderAPI } from "../reminder-api.js";
const dbPath = process.argv[2];
if (!dbPath)
    throw new Error("Supply a new test database path (never use the production database).");
const port = process.env.REMINDER_TEST_PORT === undefined ? 3000 : Number(process.env.REMINDER_TEST_PORT);
if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error("REMINDER_TEST_PORT must be an integer from 0 to 65535.");
// Exclusive creation fails for any existing file or symlink, including an empty
// one. A mistaken path can never cause tests to open a user's database.
try {
    closeSync(openSync(dbPath, "wx", 0o600));
}
catch (error) {
    if (error.code === "EEXIST")
        throw new Error("Refusing an existing database path. Choose a new disposable test database file.");
    throw error;
}
const api = createReminderAPI(dbPath);
const files = { "/": ["index.html", "text/html"], "/index.html": ["index.html", "text/html"], "/script.js": ["script.js", "text/javascript"], "/style.css": ["style.css", "text/css"] };
// Forward test HTTP requests to the actual API or public files.
const server = createServer(async (req, res) => {
    try {
        const body = [];
        for await (const chunk of req)
            body.push(chunk);
        const request = new Request(`http://${req.headers.host || `127.0.0.1:${server.address().port}`}${req.url}`, { method: req.method, headers: req.headers, ...(body.length ? { body: Buffer.concat(body) } : {}) });
        let response = await api.handle(request);
        if (!response) {
            const file = files[new URL(request.url).pathname];
            response = file ? new Response(await readFile(new URL(`../public/${file[0]}`, import.meta.url)), { headers: { "Content-Type": file[1] } }) : new Response("Not found", { status: 404 });
        }
        res.writeHead(response.status, { ...Object.fromEntries(response.headers), "X-Reminder-Test-Server": "isolated" });
        res.end(Buffer.from(await response.arrayBuffer()));
    }
    catch (e) {
        console.error(e);
        res.writeHead(500, { "X-Reminder-Test-Server": "isolated" }).end();
    }
});
server.listen(port, "127.0.0.1", () => console.log(`Test server ready at http://127.0.0.1:${server.address().port}`));
server.on("close", () => api.close());
for (const signal of ["SIGTERM", "SIGINT"])
    process.on(signal, () => server.close(() => process.exit(0)));
