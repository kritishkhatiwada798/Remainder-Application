// Check the six reminder fields by changing one value at a time.
// Run from the project folder with: node --test tests/portfolio-validation-test.js
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReminderAPI } from '../reminder-api.js';

const reject = Symbol('expect rejection');
const base = {
    title: 'Submit portfolio', notes: 'Bring the test log',
    date: '2030-06-05', time: '14:30', priority: 'High', category: 'Study'
};
const account = { name: 'Portfolio Tester', email: 'portfolio@example.test', password: 'LocalTestOnly2030' };

// Each row gives the type, the input, and the expected value in the database.
// An undefined input leaves the property out of the JSON request.
function lengthCases(letter, minimum, maximum, midpoint) {
    const cases = [];
    if (minimum > 0) cases.push(['Below minimum', '', reject]);
    for (const [label, size] of [
        ['Minimum', minimum], ['Minimum + 1', minimum + 1], ['Mid-range', midpoint],
        ['Maximum − 1', maximum - 1], ['Maximum', maximum]
    ]) {
        const value = letter.repeat(size);
        cases.push([label, value, value]);
    }
    cases.push(['Maximum + 1', letter.repeat(maximum + 1), reject]);
    cases.push(['Extreme high', letter.repeat(maximum * 2), reject]);
    return cases;
}

const plans = {
    title: [
        ...lengthCases('A', 1, 200, 100),
        ['Missing', undefined, reject], ['Blank', '   ', reject],
        ['Wrong type', 123, reject], ['Trim spaces', '  Read notes  ', 'Read notes']
    ],
    notes: [
        ...lengthCases('N', 0, 10000, 5000),
        ['Missing', undefined, ''], ['Null', null, ''], ['Wrong type', 123, reject]
    ],
    date: [
        ['Below minimum', '0000-12-31', reject], ['Minimum', '0001-01-01', '0001-01-01'],
        ['Minimum + 1 day', '0001-01-02', '0001-01-02'], ['Typical day', '2030-06-05', '2030-06-05'],
        ['Maximum − 1 day', '9999-12-30', '9999-12-30'], ['Maximum', '9999-12-31', '9999-12-31'],
        ['Above maximum', '10000-01-01', reject], ['Leap century', '2000-02-29', '2000-02-29'],
        ['Common century', '2100-02-29', reject], ['Short month', '2030-04-31', reject],
        ['Wrong format', '05/06/2030', reject], ['Missing', undefined, reject], ['Wrong type', 20300605, reject]
    ],
    time: [
        ['Below minimum hour', '-01:00', reject], ['Minimum', '00:00', '00:00'],
        ['Minimum + 1 min', '00:01', '00:01'], ['Midday', '12:00', '12:00'],
        ['Maximum − 1 min', '23:58', '23:58'], ['Maximum', '23:59', '23:59'],
        ['Above maximum', '24:00', reject], ['Minute overflow', '12:60', reject],
        ['Wrong format', '9:05', reject], ['Missing', undefined, reject], ['Wrong type', 930, reject]
    ],
    priority: [
        ['Allowed', 'Low', 'Low'], ['Allowed', 'Medium', 'Medium'], ['Allowed', 'High', 'High'],
        ['Missing', undefined, 'Medium'], ['Null', null, 'Medium'], ['Empty', '', reject],
        ['Unknown choice', 'Urgent', reject], ['Wrong case', 'high', reject], ['Wrong type', 2, reject]
    ],
    category: [
        ...lengthCases('C', 1, 80, 40), ['Blank', '   ', reject],
        ['Missing', undefined, 'Personal'], ['Null', null, 'Personal'],
        ['Wrong type', 42, reject], ['Custom category', 'Reading', 'Reading'],
        ['Trim spaces', '  Study  ', 'Study']
    ]
};

async function send(api, method, path, body, session = '') {
    const response = await api.handle(new Request('http://localhost' + path, {
        method, headers: { 'Content-Type': 'application/json', Cookie: session },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    }));
    return { status: response.status, data: await response.json(), headers: response.headers };
}

async function register(api) {
    const response = await send(api, 'POST', '/api/auth/register', account);
    assert.equal(response.status, 201);
    return response.headers.get('set-cookie').split(';')[0];
}

function show(value) {
    if (value === undefined) return 'Field omitted';
    if (value === null) return 'null';
    if (typeof value !== 'string') return String(value) + ' (number)';
    if (/^([ACN])\1*$/.test(value)) return value.length + ' × ' + value[0];
    if (value === '') return 'Empty string';
    if (value.trim() === '') return value.length + ' spaces';
    return '“' + value + '”';
}

for (const [field, cases] of Object.entries(plans)) {
    describe('Reminder field: ' + field, () => {
        let api, session;
        before(async () => {
            api = createReminderAPI(':memory:');
            session = await register(api);
        });
        after(() => api.close());

        cases.forEach(([type, value, expected], index) => {
            it(field + ' ' + (index + 1) + ' – ' + type, async t => {
                const list = () => send(api, 'GET', '/api/reminders', undefined, session);
                const beforeSave = await list();
                assert.equal(beforeSave.status, 200);
                const result = await send(api, 'POST', '/api/reminders', { ...base, [field]: value }, session);
                const afterSave = await list();
                assert.equal(afterSave.status, 200);
                const difference = afterSave.data.length - beforeSave.data.length;
                const actual = { field, index: index + 1, type, input: show(value), status: result.status, difference };
                if (expected === reject) {
                    assert.equal(result.status, 400);
                    assert.deepEqual(afterSave.data, beforeSave.data);
                    actual.expected = 'Reject';
                    actual.saved = false;
                } else {
                    assert.equal(result.status, 201);
                    assert.equal(difference, 1);
                    const row = afterSave.data.find(record => record.id === result.data.id);
                    assert.ok(row);
                    assert.equal(row[field], expected);
                    assert.equal(result.data[field], expected);
                    actual.expected = show(expected);
                    actual.saved = show(row[field]);
                }
                t.diagnostic('PORTFOLIO ' + JSON.stringify(actual));
            });
        });
    });
}

it('A new account starts empty and sees its reminders in date and time order after the database reopens', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'portfolio-db-'));
    const path = join(folder, 'test.sqlite');
    let api = createReminderAPI(path);
    try {
        const session = await register(api);
        const first = await send(api, 'GET', '/api/reminders', undefined, session);
        assert.equal(first.status, 200);
        assert.deepEqual(first.data, []);
        const entries = [
            { ...base, title: 'Submit notes', date: '2030-06-06', time: '09:00' },
            { ...base, title: 'Review draft', time: '15:00' },
            { ...base, title: 'Read brief', time: '09:00' }
        ];
        const saved = [];
        for (const entry of entries) {
            const response = await send(api, 'POST', '/api/reminders', entry, session);
            assert.equal(response.status, 201);
            saved.push(response.data);
        }
        const ordered = [saved[2], saved[1], saved[0]];
        const firstList = await send(api, 'GET', '/api/reminders', undefined, session);
        assert.equal(firstList.status, 200);
        assert.deepEqual(firstList.data, ordered);
        api.close();
        api = createReminderAPI(path);
        const reopened = await send(api, 'GET', '/api/reminders', undefined, session);
        assert.equal(reopened.status, 200);
        assert.deepEqual(reopened.data, ordered);
    } finally {
        api.close();
        rmSync(folder, { recursive: true, force: true });
    }
});
