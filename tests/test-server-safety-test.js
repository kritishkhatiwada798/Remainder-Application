// Check that the test server cannot open or change an existing database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
const adapter = fileURLToPath(new URL('./node-test-server.js', import.meta.url));
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
test('browser test adapter refuses existing databases, empty files and symlinks without changing bytes', t => {
    const dir = mkdtempSync(join(tmpdir(), 'test-server-safety-'));
    try {
        const path = join(dir, 'keep.db'), empty = join(dir, 'empty.db'), link = join(dir, 'linked.db');
        const db = new DatabaseSync(path);
        db.exec("CREATE TABLE retained_data (message TEXT); INSERT INTO retained_data VALUES ('Keep this database unchanged')");
        db.close();
        writeFileSync(empty, '');
        const candidates = [path, empty];
        try {
            symlinkSync(path, link, 'file');
            candidates.push(link);
        }
        catch (error) {
            if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(error.code))
                throw error;
            t.diagnostic('Symlink case unavailable without Windows symlink permission; existing-file protection still checked.');
        }
        const before = digest(path), emptyBefore = digest(empty);
        for (const candidate of candidates) {
            const result = spawnSync(process.execPath, [adapter, candidate], {
                encoding: 'utf8', timeout: 5000, env: { ...process.env, REMINDER_TEST_PORT: '0' }
            });
            assert.equal(result.error, undefined);
            assert.notEqual(result.status, 0);
            assert.match(result.stderr, /Refusing an existing database path/);
            assert.equal(digest(path), before);
            assert.equal(digest(empty), emptyBefore);
        }
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
test('new disposable test servers identify themselves before any registration', { timeout: 10000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'test-server-live-'));
    let child, exited;
    try {
        child = spawn(process.execPath, [adapter, join(dir, 'fresh.db')], {
            env: { ...process.env, REMINDER_TEST_PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe']
        });
        exited = once(child, 'exit');
        let output = '', errors = '';
        child.stderr.on('data', chunk => { errors += chunk; });
        const origin = await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Test server did not start: ' + errors)), 4000);
            child.once('error', error => { clearTimeout(timeout); reject(error); });
            child.once('exit', code => { clearTimeout(timeout); reject(new Error('Test server exited before ready: ' + code + ' ' + errors)); });
            child.stdout.on('data', chunk => {
                output += chunk;
                const match = /Test server ready at (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
                if (match) {
                    clearTimeout(timeout);
                    resolve(match[1]);
                }
            });
        });
        const probe = await fetch(origin + '/api/reminders');
        await probe.json();
        assert.equal(probe.status, 401);
        assert.equal(probe.headers.get('x-reminder-test-server'), 'isolated');
        const home = await fetch(origin);
        const html = await home.text();
        assert.equal(home.status, 200);
        assert.match(html, /Reminder App/);
        assert.equal(home.headers.get('x-reminder-test-server'), 'isolated');
        const registration = await fetch(origin + '/api/auth/register', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Disposable test', email: 'disposable@example.com', password: 'test-password-123' })
        });
        await registration.json();
        assert.equal(registration.status, 201);
        assert.equal(registration.headers.get('x-reminder-test-server'), 'isolated');
        const missing = await fetch(origin + '/not-present');
        await missing.text();
        assert.equal(missing.status, 404);
        assert.equal(missing.headers.get('x-reminder-test-server'), 'isolated');
    }
    finally {
        if (child && child.exitCode === null)
            child.kill('SIGTERM');
        if (exited)
            await exited;
        rmSync(dir, { recursive: true, force: true });
    }
});
