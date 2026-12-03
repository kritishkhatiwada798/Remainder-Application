// Test calendar calculations using the actual frontend code and small fake HTML elements.
// Calendar/date regression tests against the actual frontend functions.
// The small DOM stub records rendered content; it is not a browser or layout test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import vm from "node:vm";
const previousTimezone = process.env.TZ;
process.env.TZ = "Europe/Copenhagen";
after(() => {
    if (previousTimezone === undefined)
        delete process.env.TZ;
    else
        process.env.TZ = previousTimezone;
});
const source = readFileSync(new URL("../public/script.js", import.meta.url), "utf8");
// Read a section of the real frontend source for testing.
function exactSection(start, end) {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from + start.length);
    assert.ok(from >= 0 && to > from, `Frontend section not found: ${start}`);
    return source.slice(from, to);
}
const functions = [
    exactSection("function localDate(", "async function request("),
    exactSection("function resetCalendar(", '$("calendarPrev").addEventListener'),
    exactSection("function displayReminder(", 'for (const id of ["priorityFilter"'),
    exactSection("function validLocalReminderTime(", 'reminderForm.addEventListener("submit"'),
].join("\n");
// Provide the HTML element methods needed by the calendar tests.
class Element {
    constructor(tag, document) {
        this.tagName = tag;
        this.document = document;
        this.dataset = {};
        this.attributes = new Map();
        this.children = [];
        this.className = "";
        this.text = "";
        this.disabled = false;
        this.classList = {
            contains: name => this.className.split(/\s+/).includes(name),
            toggle: (name, force) => {
                const classes = new Set(this.className.split(/\s+/).filter(Boolean));
                const include = force ?? !classes.has(name);
                if (include)
                    classes.add(name);
                else
                    classes.delete(name);
                this.className = [...classes].join(" ");
                return include;
            },
        };
    }
    set textContent(value) { this.text = String(value); this.children = []; }
    get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.text = ""; this.children = [...children]; }
    contains(target) { return this === target || this.children.some(child => child.contains(target)); }
    focus() { this.document.activeElement = this; }
    querySelector(selector) {
        const key = selector.match(/^\[data-date="([^"]+)"\]$/)?.[1];
        if (key === undefined)
            throw new Error(`Unsupported stub selector: ${selector}`);
        return this.children.find(child => child.dataset.date === key) ?? null;
    }
}
// Create a small test environment for the calendar.
function calendar() {
    const elements = new Map();
    const document = {
        activeElement: null,
        createElement(tag) { return new Element(tag, document); },
        getElementById(id) {
            if (!elements.has(id))
                elements.set(id, new Element("div", document));
            return elements.get(id);
        },
    };
    const context = vm.createContext({ document, Date });
    vm.runInContext(`
        const $ = id => document.getElementById(id);
        const priorities = ["High", "Medium", "Low"];
        let reminders = [], calendarDate = "2028-02-01", calendarMonth = "2028-02";
        ${functions}
    `, context);
    const run = script => vm.runInContext(script, context);
    return {
        run,
        element: id => document.getElementById(id),
        show(month, selected = month + "-01", reminders = []) {
            context.input = { month, selected, reminders };
            run("calendarMonth=input.month; calendarDate=input.selected; reminders=input.reminders; renderCalendar();");
        },
        dates() { return document.getElementById("calendarDays").children.filter(child => child.dataset.date); },
        day(date) { return this.dates().find(child => child.dataset.date === date); },
        agendaIds() { return document.getElementById("calendarReminders").children.map(child => Number(child.dataset.id)); },
    };
}
test("calendar renders Gregorian leap years, non-leap centuries and four-digit years below 100", () => {
    const app = calendar();
    for (const [month, length] of [["2028-02", 29], ["2100-02", 28], ["2000-02", 29], ["0099-02", 28], ["0096-02", 29]]) {
        app.show(month);
        assert.equal(app.dates().length, length, month);
        assert.equal(app.dates()[0].dataset.date, `${month}-01`);
        assert.equal(app.dates().at(-1).dataset.date, `${month}-${length}`);
        assert.ok(app.dates().every(day => day.dataset.date.startsWith(month + "-")), "Calendar must not shift ancient years into the 1900s");
        assert.equal(app.day(`${month}-01`).getAttribute("aria-pressed"), "true");
    }
});
test("calendar navigation crosses years and stops at supported date bounds", () => {
    const app = calendar();
    app.show("2027-12", "2027-12-20");
    app.run("moveCalendarMonth(1)");
    assert.equal(app.run("calendarMonth"), "2028-01");
    assert.equal(app.run("calendarDate"), "2028-01-01");
    app.run("moveCalendarMonth(-1)");
    assert.equal(app.run("calendarMonth"), "2027-12");
    app.show("0099-12");
    app.run("moveCalendarMonth(1)");
    assert.equal(app.run("calendarMonth"), "0100-01");
    app.run("moveCalendarMonth(-1)");
    assert.equal(app.run("calendarMonth"), "0099-12");
    app.show("0001-01");
    assert.equal(app.element("calendarPrev").disabled, true);
    app.run("moveCalendarMonth(-1)");
    assert.equal(app.run("calendarMonth"), "0001-01");
    app.run("moveCalendarMonth(1)");
    assert.equal(app.run("calendarMonth"), "0001-02");
    assert.equal(app.element("calendarPrev").disabled, false);
    app.show("9999-12");
    assert.equal(app.element("calendarNext").disabled, true);
    app.run("moveCalendarMonth(1)");
    assert.equal(app.run("calendarMonth"), "9999-12");
    app.run("moveCalendarMonth(-1)");
    assert.equal(app.run("calendarMonth"), "9999-11");
    assert.equal(app.element("calendarNext").disabled, false);
});
test("selected day counts pending reminders on effective snooze dates and sorts its agenda", () => {
    const app = calendar();
    const reminder = (id, patch = {}) => ({
        id, title: `Reminder ${id}`, notes: "Details", date: "2028-02-29", time: "10:00",
        priority: "High", category: "Personal", completed: 0, snooze_until: null, ...patch,
    });
    const rows = [
        reminder(1, { date: "2028-02-28", time: "23:59", snooze_until: new Date("2028-02-29T00:04:00").getTime() }),
        reminder(3, { priority: "Low" }),
        reminder(7),
        reminder(2),
        reminder(4, { completed: 1 }),
        reminder(5, { date: "2028-02-28" }),
        reminder(6, { snooze_until: new Date("2028-03-01T00:03:00").getTime() }),
    ];
    app.show("2028-02", "2028-02-29", rows);
    assert.equal(app.day("2028-02-29").dataset.count, "4");
    assert.equal(app.day("2028-02-28").dataset.count, "1");
    assert.equal(app.day("2028-02-29").classList.contains("has-reminders"), true);
    const badge = app.day("2028-02-29").children.find(child => child.className === "calendar-day-count");
    assert.equal(badge.textContent, "4");
    assert.match(app.day("2028-02-29").getAttribute("aria-label"), /4 reminders$/);
    assert.equal(app.element("calendarDateCount").textContent, "4 pending reminders");
    assert.deepEqual(app.agendaIds(), [1, 2, 7, 3]);
    assert.ok(!app.agendaIds().includes(4), "Completed reminders belong only to Completed");
    assert.match(app.element("calendarReminders").textContent, /Snoozed until/);
    app.show("2028-03", "2028-03-01", rows);
    assert.equal(app.day("2028-03-01").dataset.count, "1");
    assert.deepEqual(app.agendaIds(), [6]);
    assert.equal(app.element("calendarDateCount").textContent, "1 pending reminder");
});
test("a day without pending reminders has no badge and a useful empty state", () => {
    const app = calendar();
    app.show("2028-02", "2028-02-02", [{ id: 1, title: "Already completed", date: "2028-02-02", time: "09:00", completed: 1 }]);
    const day = app.day("2028-02-02");
    assert.equal(day.dataset.count, "0");
    assert.equal(day.classList.contains("has-reminders"), false);
    assert.equal(day.children.some(child => child.className === "calendar-day-count"), false);
    assert.equal(app.element("calendarDateCount").textContent, "0 pending reminders");
    assert.match(app.element("calendarReminders").textContent, /No reminders for this day/);
});
test("local-time validation rejects Copenhagen's spring DST gap and malformed dates", () => {
    const app = calendar();
    assert.equal(new Date("2027-03-28T01:30:00").getTimezoneOffset(), -60, "Test requires Copenhagen timezone data");
    assert.equal(new Date("2027-03-28T03:30:00").getTimezoneOffset(), -120, "Test requires Copenhagen timezone data");
    assert.equal(app.run('validLocalReminderTime("2027-03-28", "02:30")'), false);
    assert.equal(app.run('validLocalReminderTime("2027-03-28", "01:30")'), true);
    assert.equal(app.run('validLocalReminderTime("2027-03-28", "03:30")'), true);
    assert.equal(app.run('validLocalReminderTime("2028-02-29", "10:00")'), true);
    assert.equal(app.run('validLocalReminderTime("2027-02-29", "10:00")'), false);
    assert.equal(app.run('validLocalReminderTime("2028-02-30", "10:00")'), false);
    assert.equal(app.run('validLocalReminderTime("2028-02-29", "24:00")'), false);
    assert.equal(app.run('validLocalReminderTime("0099-02-28", "10:00")'), true);
});
