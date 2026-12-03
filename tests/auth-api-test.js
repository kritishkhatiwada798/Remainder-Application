// Test registration, login, password storage and private reminder access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReminderAPI } from '../reminder-api.js';
test('account security, isolation, password hashing, persistence, logout and expiry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'auth-test-')), path = join(dir, 'test.db');
    let api = createReminderAPI(path);
    const send = async (path, method = 'GET', body, cookie = '', headers = {}) => {
        const res = await api.handle(new Request('http://localhost' + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
        return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0], setCookie: res.headers.get('set-cookie') };
    };
    const reg = '/api/auth/register', login = '/api/auth/login', session = '/api/auth/session', logout = '/api/auth/logout', r = '/api/reminders';
    const a = { name: 'Alice', email: 'alice@example.com', password: 'long-password-1' }, b = { name: 'Bob', email: 'bob@example.com', password: 'long-password-2' };
    const reminder = { title: 'Alice private reminder', date: '2030-01-01', time: '12:00', priority: 'High', category: 'Work' };
    try {
        assert.equal((await send(r)).status, 401);
        assert.equal((await send(reg, 'POST', { ...a, password: 'short' })).status, 400);
        assert.equal((await send(reg, 'POST', a, '', { Origin: 'https://evil.example' })).status, 403);
        const A = await send(reg, 'POST', a), B = await send(reg, 'POST', b);
        assert.equal(A.status, 201);
        assert.equal(B.status, 201);
        assert.match(A.setCookie, /HttpOnly; SameSite=Strict/);
        assert.deepEqual(Object.keys(A.data.user), ['id', 'name', 'email', 'avatar', 'alarm_sound', 'alarm_volume']);
        assert.equal((await send(reg, 'POST', { ...a, email: 'ALICE@example.com' })).status, 409);
        assert.equal((await send(login, 'POST', { ...a, password: 'wrong' })).status, 401);
        assert.equal((await send(session, 'GET', undefined, A.cookie)).data.user.name, 'Alice');
        const saved = await send(r, 'POST', reminder, A.cookie);
        assert.equal(saved.status, 201);
        const item = r + '/' + saved.data.id;
        assert.deepEqual((await send(r, 'GET', undefined, B.cookie)).data, []);
        assert.equal((await send(item, 'PUT', reminder, B.cookie)).status, 404);
        assert.equal((await send(item, 'DELETE', undefined, B.cookie)).status, 404);
        assert.equal((await send(item + '/alarm', 'PATCH', { action: 'dismiss', date: reminder.date, time: reminder.time, snooze_until: null }, B.cookie)).status, 404);
        assert.equal((await send(r, 'GET', undefined, B.cookie, { 'X-Reminder-User': String(A.data.user.id) })).status, 401);
        assert.equal((await send(r, 'POST', reminder, A.cookie, { Origin: 'https://evil.example' })).status, 403);
        api.close();
        api = createReminderAPI(path);
        assert.equal((await send(r, 'GET', undefined, A.cookie)).data[0].title, reminder.title);
        const db = new DatabaseSync(path);
        const users = db.prepare('SELECT * FROM users').all();
        assert.notEqual(users[0].password_hash, a.password);
        assert.notEqual(users[0].salt, users[1].salt);
        assert.equal(users[0].password_hash.length, 128);
        assert.ok(db.prepare('SELECT token_hash FROM sessions').all().every(x => !A.cookie.includes(x.token_hash)));
        db.close();
        assert.equal((await send(logout, 'POST', undefined, A.cookie)).status, 200);
        assert.equal((await send(r, 'GET', undefined, A.cookie)).status, 401);
        const again = await send(login, 'POST', a);
        assert.equal(again.status, 200);
        assert.notEqual(again.cookie, A.cookie);
        assert.equal((await send(r, 'GET', undefined, again.cookie)).data.length, 1);
        const db2 = new DatabaseSync(path);
        db2.exec('UPDATE sessions SET expires_at=0');
        db2.close();
        assert.equal((await send(r, 'GET', undefined, again.cookie)).status, 401);
    }
    finally {
        api.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
