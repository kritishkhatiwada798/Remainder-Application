// Test error handling, account protection, older databases and conflicting edits.
// Regression checks added during the V8 application review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReminderAPI } from '../reminder-api.js';
const account = { name: 'Review User', email: 'review@example.com', password: 'review-password-123' };
const reminder = { title: 'Original title', notes: 'Original notes', date: '2030-01-02', time: '12:00', priority: 'High', category: 'Work' };
const action = (r, value) => ({ action: value, date: r.date, time: r.time, snooze_until: r.snooze_until, revision: r.revision });
// Send a request directly to the real API handler.
async function send(api, path, method = 'GET', body, cookie = '', headers = {}) {
    const response = await api.handle(new Request('http://localhost' + path, {
        method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    }));
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
// Pause a request so a session change can be tested before it finishes.
function pausedRequest(api, path, method, body, cookie) {
    let controller;
    const stream = new ReadableStream({ start(value) { controller = value; } });
    const response = api.handle(new Request('http://localhost' + path, {
        method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: stream, duplex: 'half'
    }));
    return { response, finish() { controller.enqueue(new TextEncoder().encode(JSON.stringify(body))); controller.close(); } };
}
test('revoked sessions cannot finish create, edit or alarm requests after logout', async () => {
    const api = createReminderAPI(':memory:');
    try {
        let session = await send(api, '/api/auth/register', 'POST', account);
        const saved = await send(api, '/api/reminders', 'POST', reminder, session.cookie);
        const path = `/api/reminders/${saved.data.id}`;
        for (const [endpoint, method, body] of [
            ['/api/reminders', 'POST', { ...reminder, title: 'Must not be created' }],
            [path, 'PUT', { ...saved.data, title: 'Must not replace original' }],
            [path + '/alarm', 'PATCH', action(saved.data, 'dismiss')]
        ]) {
            const pending = pausedRequest(api, endpoint, method, body, session.cookie);
            assert.equal((await send(api, '/api/auth/logout', 'POST', undefined, session.cookie)).status, 200);
            pending.finish();
            assert.equal((await pending.response).status, 401);
            session = await send(api, '/api/auth/login', 'POST', account);
            const rows = await send(api, '/api/reminders', 'GET', undefined, session.cookie);
            assert.deepEqual(rows.data, [saved.data]);
        }
    }
    finally {
        api.close();
    }
});
test('account deletion and password revocation cancel pending reminder writes', async () => {
    const api = createReminderAPI(':memory:');
    try {
        const original = await send(api, '/api/auth/register', 'POST', account);
        const second = await send(api, '/api/auth/login', 'POST', account);
        const pending = pausedRequest(api, '/api/reminders', 'POST', reminder, original.cookie);
        assert.equal((await send(api, '/api/auth/password', 'POST', { current_password: account.password, new_password: 'new-review-password' }, second.cookie)).status, 200);
        pending.finish();
        assert.equal((await pending.response).status, 401);
        const deletionPending = pausedRequest(api, '/api/reminders', 'POST', reminder, second.cookie);
        assert.equal((await send(api, '/api/auth/delete', 'POST', { current_password: 'new-review-password', confirmation: 'DELETE' }, second.cookie)).status, 200);
        deletionPending.finish();
        assert.equal((await deletionPending.response).status, 401);
        const fresh = await send(api, '/api/auth/register', 'POST', account);
        assert.deepEqual((await send(api, '/api/reminders', 'GET', undefined, fresh.cookie)).data, []);
    }
    finally {
        api.close();
    }
});
test('revisions reject stale alarm actions, edits and deletes without changing another user data', async () => {
    const api = createReminderAPI(':memory:');
    try {
        const a = await send(api, '/api/auth/register', 'POST', account);
        const b = await send(api, '/api/auth/register', 'POST', { ...account, email: 'other-review@example.com' });
        let saved = (await send(api, '/api/reminders', 'POST', reminder, a.cookie)).data;
        assert.equal(saved.revision, 1);
        const path = `/api/reminders/${saved.id}`;
        const edited = await send(api, path, 'PUT', { ...saved, title: 'Edited but same due time' }, a.cookie);
        assert.equal(edited.status, 200);
        assert.equal(edited.data.revision, 2);
        for (const value of ['snooze', 'dismiss'])
            assert.equal((await send(api, path + '/alarm', 'PATCH', action(saved, value), a.cookie)).status, 409);
        assert.equal((await send(api, path, 'PUT', { ...saved, title: 'Stale overwrite' }, a.cookie)).status, 409);
        assert.equal((await send(api, path + '?revision=1', 'DELETE', undefined, a.cookie)).status, 409);
        assert.equal((await send(api, path + '?revision=bad', 'DELETE', undefined, a.cookie)).status, 400);
        assert.equal((await send(api, path, 'PUT', { ...edited.data, revision: '2' }, a.cookie)).status, 400);
        assert.equal((await send(api, path, 'PUT', edited.data, b.cookie)).status, 404);
        assert.equal((await send(api, path + '/alarm', 'PATCH', action(saved, 'dismiss'), b.cookie)).status, 404);
        assert.equal((await send(api, path + '?revision=1', 'DELETE', undefined, b.cookie)).status, 404);
        assert.deepEqual((await send(api, '/api/reminders', 'GET', undefined, a.cookie)).data, [edited.data]);
        saved = (await send(api, path + '/alarm', 'PATCH', action(edited.data, 'snooze'), a.cookie)).data;
        assert.equal(saved.revision, 3);
        assert.ok(saved.snooze_until);
        assert.equal((await send(api, path + '/alarm', 'PATCH', action(edited.data, 'dismiss'), a.cookie)).status, 409);
        saved = (await send(api, path + '/alarm', 'PATCH', action(saved, 'dismiss'), a.cookie)).data;
        assert.equal(saved.revision, 4);
        assert.equal(saved.completed, 1);
        saved = (await send(api, path, 'PUT', { ...saved, completed: false }, a.cookie)).data;
        assert.equal(saved.revision, 5);
        assert.equal(saved.completed, 0);
        assert.equal((await send(api, path + '?revision=4', 'DELETE', undefined, a.cookie)).status, 409);
        assert.equal((await send(api, path + '?revision=5', 'DELETE', undefined, a.cookie)).status, 200);
        // Existing clients without a revision are retained for upgrade compatibility.
        const legacy = (await send(api, '/api/reminders', 'POST', reminder, a.cookie)).data;
        assert.equal((await send(api, `/api/reminders/${legacy.id}`, 'PUT', reminder, a.cookie)).status, 200);
    }
    finally {
        api.close();
    }
});
test('revision migration preserves legacy reminder content and survives reopening', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'review-migration-')), path = join(dir, 'test.db');
    let api;
    try {
        const old = new DatabaseSync(path);
        old.exec(`CREATE TABLE reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, notes TEXT DEFAULT '', date TEXT NOT NULL, time TEXT NOT NULL, priority TEXT DEFAULT 'Medium', category TEXT DEFAULT 'Personal', completed INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
            INSERT INTO reminders(title,notes,date,time) VALUES ('Keep legacy reminder','Keep legacy notes','2030-01-01','09:00')`);
        old.close();
        api = createReminderAPI(path);
        const a = await send(api, '/api/auth/register', 'POST', account);
        const row = (await send(api, '/api/reminders', 'GET', undefined, a.cookie)).data[0];
        assert.equal(row.revision, 1);
        assert.equal(row.notes, 'Keep legacy notes');
        assert.equal(row.title, 'Keep legacy reminder');
        const changed = await send(api, '/api/reminders/' + row.id, 'PUT', { ...row, priority: 'High' }, a.cookie);
        assert.equal(changed.data.revision, 2);
        api.close();
        api = createReminderAPI(path);
        assert.deepEqual((await send(api, '/api/reminders', 'GET', undefined, a.cookie)).data, [changed.data]);
    }
    finally {
        api?.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
test('JSON body and field limits reject malformed input while accepting valid boundaries', async () => {
    const api = createReminderAPI(':memory:');
    try {
        for (const type of ['text/plain', 'application/jsonjunk'])
            assert.equal((await send(api, '/api/auth/register', 'POST', account, '', { 'Content-Type': type })).status, 415);
        for (const body of [null, [], true, 42, 'text'])
            assert.equal((await send(api, '/api/auth/register', 'POST', body)).status, 400);
        assert.equal((await send(api, '/api/auth/register', 'POST', { ...account, extra: 'a'.repeat(17000) })).status, 413);
        const a = await send(api, '/api/auth/register', 'POST', account, '', { 'Content-Type': 'Application/JSON; charset=utf-8' });
        assert.equal(a.status, 201);
        for (const invalid of [{ title: 'a'.repeat(201) }, { notes: 'a'.repeat(10001) }, { category: 'a'.repeat(81) }, { date: '0000-01-01' }, { date: '2027-02-29' }, { date: '2030-04-31' }, { time: '24:00' }]) {
            assert.equal((await send(api, '/api/reminders', 'POST', { ...reminder, ...invalid }, a.cookie)).status, 400);
        }
        for (const date of ['0001-01-01', '2028-02-29', '9999-12-31'])
            assert.equal((await send(api, '/api/reminders', 'POST', { ...reminder, date }, a.cookie)).status, 201);
        assert.equal((await send(api, '/api/reminders', 'POST', { ...reminder, title: 'a'.repeat(200), notes: 'a'.repeat(10000), category: 'a'.repeat(80) }, a.cookie)).status, 201);
        assert.equal((await send(api, '/api/reminders', 'POST', reminder, a.cookie, { 'Content-Type': 'text/plain' })).status, 415);
        assert.equal((await send(api, '/api/reminders', 'POST', { ...reminder, extra: 'a'.repeat(65536) }, a.cookie)).status, 413);
        const invalidJSON = await api.handle(new Request('http://localhost/api/reminders', { method: 'POST', headers: { Cookie: a.cookie, 'Content-Type': 'application/json' }, body: '{' }));
        assert.equal(invalidJSON.status, 400);
        const invalidUTF8 = await api.handle(new Request('http://localhost/api/reminders', { method: 'POST', headers: { Cookie: a.cookie, 'Content-Type': 'application/json' }, body: new Uint8Array([0xFF]) }));
        assert.equal(invalidUTF8.status, 400);
        const overDeclared = await send(api, '/api/reminders', 'POST', reminder, a.cookie, { 'Content-Length': '65537' });
        assert.equal(overDeclared.status, 413);
    }
    finally {
        api.close();
    }
});
test('oversized streams are rejected without waiting for sender cancellation', { timeout: 2000 }, async () => {
    const api = createReminderAPI(':memory:');
    let cancelled = false;
    try {
        const body = new ReadableStream({
            start(controller) { controller.enqueue(new Uint8Array(17000)); },
            cancel() { cancelled = true; return new Promise(() => { }); }
        });
        const response = await api.handle(new Request('http://localhost/api/auth/register', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half'
        }));
        assert.equal(response.status, 413);
        assert.equal(cancelled, true);
    }
    finally {
        api.close();
    }
});
