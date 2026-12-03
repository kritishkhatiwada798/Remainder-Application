// Test alarm actions, reminder updates and older database upgrades.
// Run: node --test tests/alarm-api-test.js (Node 22.13+)
// Tests the same API module used by Deno, on a separate temporary database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReminderAPI } from '../reminder-api.js';
test('legacy database upgrade, alarm persistence, validation and re-arming', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'reminder-api-'));
    const path = join(dir, 'reminders.db');
    let api;
    try {
        const old = new DatabaseSync(path);
        old.exec(`CREATE TABLE reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, notes TEXT DEFAULT '', date TEXT NOT NULL, time TEXT NOT NULL, priority TEXT DEFAULT 'Medium', category TEXT DEFAULT 'Personal', completed INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
            INSERT INTO reminders (title, date, time) VALUES ('Existing reminder', '2026-01-01', '12:00');`);
        old.close();
        api = createReminderAPI(path);
        const registration = await api.handle(new Request('http://localhost/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Test User', email: 'test@example.com', password: 'test-password' }) }));
        assert.equal(registration.status, 201);
        const cookie = registration.headers.get('set-cookie').split(';')[0];
        async function send(suffix = '', method = 'GET', body) {
            const res = await api.handle(new Request('http://localhost/api/reminders' + suffix, { method, headers: { 'Cookie': cookie, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
            return [res.status, await res.json()];
        }
        let [code, rows] = await send();
        assert.equal(code, 200);
        assert.equal(rows[0].title, 'Existing reminder');
        assert.equal(rows[0].snooze_until, null);
        const original = rows[0];
        const action = (r, action) => ({ action, date: r.date, time: r.time, snooze_until: r.snooze_until });
        let before = Date.now();
        let [s, snoozed] = await send('/1/alarm', 'PATCH', action(original, 'snooze'));
        assert.equal(s, 200);
        assert.ok(snoozed.snooze_until >= before + 300000 && snoozed.snooze_until <= Date.now() + 300000);
        assert.equal(snoozed.completed, 0);
        assert.equal((await send('/1/alarm', 'PATCH', action(original, 'dismiss')))[0], 409);
        api.close();
        api = createReminderAPI(path);
        assert.equal((await send())[1][0].snooze_until, snoozed.snooze_until);
        let [d, dismissed] = await send('/1/alarm', 'PATCH', action(snoozed, 'dismiss'));
        assert.equal(d, 200);
        assert.equal(dismissed.completed, 1);
        assert.equal(dismissed.snooze_until, null);
        api.close();
        api = createReminderAPI(path);
        assert.equal((await send())[1][0].completed, 1);
        assert.equal((await send('/1/alarm', 'PATCH', action(dismissed, 'dismiss')))[0], 409);
        const updated = { ...dismissed, title: 'Rearmed', date: '2027-01-01', completed: false };
        assert.equal((await send('/1', 'PUT', updated))[1].completed, 0);
        assert.equal((await send('/1', 'PUT', { ...updated, date: '2027-02-30' }))[0], 400);
        assert.equal((await send('', 'POST', { ...updated, time: '25:00' }))[0], 400);
        assert.equal((await send('', 'POST', { ...updated, title: '   ' }))[0], 400);
        assert.equal((await send('/999/alarm', 'PATCH', action(updated, 'snooze')))[0], 404);
        assert.equal((await send('/1/alarm', 'PATCH', { ...action(updated, 'bad') }))[0], 400);
        assert.equal((await send('/1', 'DELETE'))[0], 200);
        assert.deepEqual((await send())[1], []);
    }
    finally {
        api?.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
