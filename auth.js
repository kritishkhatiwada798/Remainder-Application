// Account authentication shared by the Deno server and Node test adapter.
import { Buffer } from 'node:buffer';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
// Sessions last seven days. Store hashes instead of raw session tokens.
const SESSION_AGE = 7 * 24 * 60 * 60;
const tokenHash = token => createHash('sha256').update(token).digest('hex');
// Hash each password with its own salt so plain passwords are not stored.
const hashPassword = (password, salt) => scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const dummySalt = randomBytes(16).toString('hex');
const tones = ['classic', 'gentle', 'digital', 'chime'];
// Return only account details the frontend needs, never password hashes.
const publicUser = row => ({ id: row.id, name: row.name, email: row.email, avatar: row.avatar ?? null, alarm_sound: row.alarm_sound ?? 'classic', alarm_volume: row.alarm_volume ?? 70 });
// Store an error message together with its HTTP status code.
export class RequestError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
}
// Read the request in small parts and reject it if it is too large.
export async function readJSON(req, maxBytes) {
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        throw new RequestError('JSON required.', 415);
    }
    if (!req.body)
        throw new RequestError('Invalid JSON.');
    const declared = req.headers.get('content-length');
    if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
        void req.body.cancel().catch(() => { });
        throw new RequestError('Request is too large.', 413);
    }
    const reader = req.body.getReader(), chunks = [];
    let size = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done)
                break;
            size += value.byteLength;
            if (size > maxBytes) {
                // Reject the request without waiting for the sender to finish.
                void reader.cancel().catch(() => { });
                throw new RequestError('Request is too large.', 413);
            }
            chunks.push(value);
        }
    }
    finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    let body;
    try {
        body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    }
    catch {
        throw new RequestError('Invalid JSON.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body))
        throw new RequestError('Send a JSON object.');
    return body;
}
// Check that the saved image is a small JPEG in the expected format.
function validAvatar(value) {
    if (value === null)
        return true;
    if (typeof value !== 'string' || value.length > 200000)
        return false;
    const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match)
        return false;
    const bytes = Buffer.from(match[1], 'base64');
    return bytes.toString('base64') === match[1] && bytes.length > 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217;
}
// Return JSON responses without allowing account data to be cached.
const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const error = (message, status = 400) => json({ error: message }, status);
// Build a session cookie that JavaScript cannot read.
const cookie = (req, token, age) => `reminder_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;
// Create account and session tables, then prepare the authentication routes.
export function createAuth(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
        salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
    ); CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);`);
    // Add missing columns when an older database is opened.
    const userColumns = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
    for (const [name, definition] of [['avatar', 'TEXT'], ['alarm_sound', "TEXT NOT NULL DEFAULT 'classic'"], ['alarm_volume', 'INTEGER NOT NULL DEFAULT 70']]) {
        if (!userColumns.includes(name))
            db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
    }
    if (!db.prepare('PRAGMA table_info(reminders)').all().some(c => c.name === 'user_id')) {
        db.exec('ALTER TABLE reminders ADD COLUMN user_id INTEGER REFERENCES users(id)');
    }
    db.exec('CREATE INDEX IF NOT EXISTS reminder_owner ON reminders(user_id)');
    // Track repeated login and password attempts to limit guessing.
    const attempts = new Map();
    // Read the session token from the request cookie.
    function token(req) { return /(?:^|;\s*)reminder_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.get('cookie') || '')?.[1]; }
    // Find the account linked to a valid, unexpired session.
    function user(req) {
        const t = token(req);
        if (!t)
            return null;
        return db.prepare('SELECT users.id, users.name, users.email, users.avatar, users.alarm_sound, users.alarm_volume FROM sessions JOIN users ON users.id=sessions.user_id WHERE token_hash=? AND expires_at>?').get(tokenHash(t), Date.now()) || null;
    }
    // Remove the old session and create a fresh session cookie.
    function startSession(req, row, status) {
        const old = token(req);
        if (old)
            db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(old));
        db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
        const t = randomBytes(32).toString('hex');
        db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(tokenHash(t), row.id, Date.now() + SESSION_AGE * 1000);
        return json({ user: publicUser(row) }, status, { 'Set-Cookie': cookie(req, t, SESSION_AGE) });
    }
    // Reject write requests from a different website origin.
    function sameOrigin(req) {
        const origin = req.headers.get('origin');
        return !origin || origin === new URL(req.url).origin;
    }
    // Choose the correct account action from the request URL.
    async function handle(req, path) {
        if (path === '/api/auth/session' && req.method === 'GET') {
            const row = user(req);
            return json({ user: row ? publicUser(row) : null });
        }
        // Require a valid login before changing private account details.
        if (['/api/auth/profile', '/api/auth/password', '/api/auth/delete'].includes(path)) {
            if (req.method !== 'POST')
                return error('Method not allowed.', 405);
            if (!sameOrigin(req))
                return error('Request origin not allowed.', 403);
            const initial = user(req);
            if (!initial || (req.headers.has('x-reminder-user') && req.headers.get('x-reminder-user') !== String(initial.id)))
                return error('Please sign in again.', 401);
            const body = await readJSON(req, 210000);
            const row = user(req);
            if (!row || row.id !== initial.id)
                return error('Please sign in again.', 401);
            // Validate and save the name, avatar, tone and volume.
            if (path === '/api/auth/profile') {
                const name = typeof body?.name === 'string' ? body.name.trim() : '';
                if (!name || name.length > 80 || !validAvatar(body.avatar) || !tones.includes(body.alarm_sound) || !Number.isInteger(body.alarm_volume) || body.alarm_volume < 0 || body.alarm_volume > 100)
                    return error('Invalid profile or alarm settings.');
                db.prepare('UPDATE users SET name=?,avatar=?,alarm_sound=?,alarm_volume=? WHERE id=?').run(name, body.avatar, body.alarm_sound, body.alarm_volume, row.id);
                return json({ user: publicUser(user(req)) });
            }
            // Ask for the current password before sensitive account changes.
            const password = body?.current_password;
            if (typeof password !== 'string' || !password.length || password.length > 128)
                return error('Enter your current password.');
            if (path === '/api/auth/password' && (typeof body.new_password !== 'string' || body.new_password.length < 8 || body.new_password.length > 128 || body.new_password === password))
                return error('Choose a different password of 8 to 128 characters.');
            if (path === '/api/auth/delete' && body.confirmation !== 'DELETE')
                return error('Type DELETE to confirm.');
            const now = Date.now();
            for (const [k, v] of attempts)
                if (v.until <= now)
                    attempts.delete(k);
            const key = `account:${row.id}`;
            const rate = attempts.get(key) || { count: 0, until: now + 5 * 60 * 1000 };
            if (rate.count >= 10 || attempts.size >= 2000 && !attempts.has(key))
                return error('Too many attempts. Try again in a few minutes.', 429);
            rate.count++;
            attempts.set(key, rate);
            const privateRow = db.prepare('SELECT * FROM users WHERE id=?').get(row.id);
            if (!timingSafeEqual(hashPassword(password, privateRow.salt), Buffer.from(privateRow.password_hash, 'hex')))
                return error('Current password is incorrect.', 403);
            attempts.delete(key);
            // Use a database transaction so related changes succeed or fail together.
            db.exec('BEGIN IMMEDIATE');
            try {
                if (path === '/api/auth/delete') {
                    db.prepare('DELETE FROM reminders WHERE user_id=?').run(row.id);
                    db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.id);
                    db.prepare('DELETE FROM users WHERE id=?').run(row.id);
                }
                else {
                    const salt = randomBytes(16).toString('hex');
                    db.prepare('UPDATE users SET salt=?,password_hash=? WHERE id=?').run(salt, hashPassword(body.new_password, salt).toString('hex'), row.id);
                    db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(row.id, tokenHash(token(req)));
                }
                db.exec('COMMIT');
            }
            catch (e) {
                db.exec('ROLLBACK');
                throw e;
            }
            return path === '/api/auth/delete' ? json({ success: true }, 200, { 'Set-Cookie': cookie(req, '', 0) }) : json({ success: true });
        }
        if (!['/api/auth/register', '/api/auth/login', '/api/auth/logout'].includes(path))
            return error('Not found.', 404);
        if (req.method !== 'POST')
            return error('Method not allowed.', 405);
        if (!sameOrigin(req))
            return error('Request origin not allowed.', 403);
        // Remove the session and clear its cookie when logging out.
        if (path === '/api/auth/logout') {
            const t = token(req);
            if (t)
                db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(t));
            return json({ success: true }, 200, { 'Set-Cookie': cookie(req, '', 0) });
        }
        const body = await readJSON(req, 16 * 1024);
        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = body?.password;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || typeof password !== 'string' || password.length > 128 || !password.length)
            return error('Enter a valid email and password.');
        const now = Date.now();
        for (const [key, value] of attempts)
            if (value.until <= now)
                attempts.delete(key);
        const key = `${path}:${email}`;
        const rate = attempts.get(key) || { count: 0, until: now + 5 * 60 * 1000 };
        if (rate.count >= 10 || attempts.size >= 2000 && !attempts.has(key))
            return error('Too many attempts. Try again in a few minutes.', 429);
        rate.count++;
        attempts.set(key, rate);
        // Create a new account after checking the name, email and password.
        if (path === '/api/auth/register') {
            const name = typeof body.name === 'string' ? body.name.trim() : '';
            if (!name || name.length > 80 || password.length < 8)
                return error('Enter a name and a password of at least 8 characters.');
            if (db.prepare('SELECT id FROM users WHERE email=?').get(email))
                return error('An account already exists for this email.', 409);
            const salt = randomBytes(16).toString('hex');
            const hash = hashPassword(password, salt).toString('hex');
            let id;
            // Use a database transaction so related changes succeed or fail together.
            db.exec('BEGIN IMMEDIATE');
            try {
                const first = db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0;
                id = Number(db.prepare('INSERT INTO users(name,email,salt,password_hash) VALUES (?,?,?,?)').run(name, email, salt, hash).lastInsertRowid);
                // The first local account inherits any existing, unowned SQLite reminders.
                if (first)
                    db.prepare('UPDATE reminders SET user_id=? WHERE user_id IS NULL').run(id);
                db.exec('COMMIT');
            }
            catch (e) {
                db.exec('ROLLBACK');
                throw e;
            }
            attempts.delete(key);
            return startSession(req, { id, name, email }, 201);
        }
        // Check login credentials against the stored password hash.
        const row = db.prepare('SELECT * FROM users WHERE email=?').get(email);
        const actual = hashPassword(password, row?.salt || dummySalt);
        if (!row || !timingSafeEqual(actual, Buffer.from(row.password_hash, 'hex')))
            return error('Incorrect email or password.', 401);
        attempts.delete(key);
        return startSession(req, row, 200);
    }
    return { user, handle, sameOrigin };
}
