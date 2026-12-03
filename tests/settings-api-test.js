// Test profile updates, alarm preferences, password changes and account deletion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReminderAPI } from '../reminder-api.js';
test('V4 migration, private preferences, password rotation and account deletion', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'settings-test-')), path = join(dir, 'test.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,salt TEXT NOT NULL,password_hash TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    old.close();
    let api = createReminderAPI(path);
    const send = async (path, method = 'GET', body, cookie = '', headers = {}) => {
        const res = await api.handle(new Request('http://localhost' + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
        return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
    };
    const reg = '/api/auth/register', login = '/api/auth/login', session = '/api/auth/session', profile = '/api/auth/profile', password = '/api/auth/password', del = '/api/auth/delete', r = '/api/reminders';
    const a = { name: 'Alice', email: 'alice@example.com', password: 'long-password-1' }, b = { name: 'Bob', email: 'bob@example.com', password: 'long-password-2' };
    const reminder = { title: 'Private reminder', date: '2030-01-01', time: '12:00', priority: 'High', category: 'Work' };
    const prefs = { name: 'New Alice', avatar: null, alarm_sound: 'chime', alarm_volume: 32 };
    try {
        const A = await send(reg, 'POST', a), B = await send(reg, 'POST', b);
        assert.equal(A.status, 201);
        assert.equal(B.status, 201);
        assert.equal(A.data.user.alarm_sound, 'classic');
        assert.equal(A.data.user.alarm_volume, 70);
        assert.equal((await send(profile, 'POST', prefs)).status, 401);
        assert.equal((await send(profile, 'POST', prefs, A.cookie, { Origin: 'https://evil.example' })).status, 403);
        assert.equal((await send(profile, 'POST', prefs, B.cookie, { 'X-Reminder-User': String(A.data.user.id) })).status, 401);
        for (const bad of [{ name: '' }, { alarm_sound: 'unknown' }, { alarm_volume: 101 }, { alarm_volume: 1.5 }, { avatar: 'data:image/svg+xml;base64,AAAA' }, { avatar: 'data:image/jpeg;base64,AAAA' }, { avatar: 'x'.repeat(210001) }])
            assert.ok([400, 413].includes((await send(profile, 'POST', { ...prefs, ...bad }, A.cookie)).status));
        assert.equal((await send(profile, 'POST', { ...prefs, id: B.data.user.id }, A.cookie)).data.user.name, 'New Alice');
        assert.equal((await send(session, 'GET', undefined, B.cookie)).data.user.name, 'Bob');
        assert.equal((await send(session, 'GET', undefined, B.cookie)).data.user.alarm_volume, 70);
        assert.equal((await send(r, 'POST', reminder, A.cookie)).status, 201);
        assert.equal((await send(r, 'POST', reminder, B.cookie)).status, 201);
        api.close();
        api = createReminderAPI(path);
        assert.deepEqual((await send(session, 'GET', undefined, A.cookie)).data.user, { id: A.data.user.id, email: a.email, ...prefs });
        const second = await send(login, 'POST', a);
        assert.equal((await send(password, 'POST', { current_password: 'incorrect', new_password: 'new-password-123' }, A.cookie)).status, 403);
        assert.equal((await send(password, 'POST', { current_password: a.password, new_password: 'short' }, A.cookie)).status, 400);
        assert.equal((await send(password, 'POST', { current_password: a.password, new_password: 'new-password-123' }, A.cookie)).status, 200);
        assert.equal((await send(r, 'GET', undefined, second.cookie)).status, 401);
        assert.equal((await send(r, 'GET', undefined, A.cookie)).status, 200);
        assert.equal((await send(login, 'POST', a)).status, 401);
        const again = await send(login, 'POST', { ...a, password: 'new-password-123' });
        assert.equal(again.status, 200);
        assert.equal((await send(del, 'POST', { current_password: 'new-password-123', confirmation: 'NO' }, A.cookie)).status, 400);
        assert.equal((await send(del, 'POST', { current_password: 'wrong', confirmation: 'DELETE' }, A.cookie)).status, 403);
        assert.equal((await send(del, 'POST', { current_password: 'new-password-123', confirmation: 'DELETE' }, A.cookie)).status, 200);
        assert.equal((await send(r, 'GET', undefined, A.cookie)).status, 401);
        assert.equal((await send(r, 'GET', undefined, again.cookie)).status, 401);
        assert.equal((await send(r, 'GET', undefined, B.cookie)).data.length, 1);
        const db = new DatabaseSync(path);
        assert.equal(db.prepare('SELECT count(*) n FROM users').get().n, 1);
        assert.equal(db.prepare('SELECT count(*) n FROM reminders WHERE user_id=?').get(A.data.user.id).n, 0);
        assert.equal(db.prepare('SELECT count(*) n FROM sessions WHERE user_id=?').get(A.data.user.id).n, 0);
        db.close();
        assert.equal((await send(login, 'POST', { ...a, password: 'new-password-123' })).status, 401);
        const fresh = await send(reg, 'POST', a);
        assert.equal(fresh.status, 201);
        assert.deepEqual((await send(r, 'GET', undefined, fresh.cookie)).data, []);
    }
    finally {
        api.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
