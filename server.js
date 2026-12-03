import { serveDir } from "jsr:@std/http@1/file-server";
import { createReminderAPI } from "./reminder-api.js";
// Open the reminder database and prepare the API.
const api = createReminderAPI();
// Start the local server. Send API requests to the backend and serve other files from public.
Deno.serve({ hostname: "127.0.0.1", port: 3000 }, async (req) => {
    const response = await api.handle(req);
    return response ?? serveDir(req, { fsRoot: "public" });
});
console.log("Reminder app running at http://localhost:3000");
