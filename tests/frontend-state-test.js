// Test how the frontend handles account changes, settings and alarm refreshes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
// Exercise the exact shipped state-transition functions without duplicating them.
// This complements the full browser suite; these tests do not simulate rendering.
const source = readFileSync(new URL("../public/script.js", import.meta.url), "utf8");
// Load the real function into an isolated test environment.
function loadFunction(name, context) {
    const match = source.match(new RegExp(`(?:async )?function ${name}\\([^]*?\\n}`));
    assert.ok(match, `${name} exists in public/script.js`);
    vm.runInContext(match[0], context);
}
// Create fake settings controls and account state for a test.
function settingsContext(overrides = {}) {
    const elements = new Map();
    for (const id of ["settingsForm", "passwordForm", "settingsAvatar", "saveSettings"]) {
        elements.set(id, { disabled: id === "saveSettings", reset() { }, replaceChildren() { } });
    }
    const context = vm.createContext({
        settingsBusy: false, avatarGeneration: 3, avatarReading: true, draftAvatar: "draft image",
        settingsDialog: { open: true, close() { this.open = false; } },
        $: id => elements.get(id), stopPreview() { }, resetDelete() { }, resetPasswordChange() { }, setSettingsExpanded() { }, settingsMessage() { },
        ...overrides
    });
    loadFunction("closeSettings", context);
    return { context, elements };
}
test("canceling a pending avatar read restores Save changes for the next settings visit", () => {
    const { context, elements } = settingsContext();
    vm.runInContext("closeSettings()", context);
    assert.equal(context.settingsDialog.open, false);
    assert.equal(context.avatarReading, false);
    assert.equal(context.avatarGeneration, 4, "in-flight image work is invalidated");
    assert.equal(context.draftAvatar, null);
    assert.equal(elements.get("saveSettings").disabled, false, "cancel must not strand the save button");
});
test("a forced settings close keeps Save disabled while a server write is pending", () => {
    const { context, elements } = settingsContext({ settingsBusy: true });
    vm.runInContext("closeSettings()", context);
    assert.equal(context.settingsDialog.open, true, "ordinary close cannot interrupt a pending write");
    vm.runInContext("closeSettings(true)", context);
    assert.equal(context.settingsDialog.open, false);
    assert.equal(elements.get("saveSettings").disabled, true);
});
test("closing account settings resets all private sections and password fields", () => {
    const { context, elements } = settingsContext();
    const sections = [["showPasswordForm", "passwordForm"], ["showDeleteAccount", "deleteAccountForm"], ["showAlarmPreferences", "alarmPreferences"]];
    for (const [button, panel] of sections) {
        elements.set(button, { attributes: {}, setAttribute(key, value) { this.attributes[key] = value; } });
        elements.set(panel, { hidden: false, value: "draft", reset() { this.value = ""; } });
    }
    for (const name of ["setSettingsExpanded", "resetPasswordChange", "resetDelete"])
        loadFunction(name, context);
    vm.runInContext("closeSettings()", context);
    for (const [button, panel] of sections) {
        assert.equal(elements.get(button).attributes["aria-expanded"], "false");
        assert.equal(elements.get(panel).hidden, true);
    }
    assert.equal(elements.get("passwordForm").value, "");
    assert.equal(elements.get("deleteAccountForm").value, "");
});
// Allow a test to control when a server response arrives.
function requestContext() {
    let deliver;
    const response = new Promise(resolve => { deliver = resolve; });
    const context = vm.createContext({
        API_URL: "/api/reminders", currentUser: { id: 1 }, authGeneration: 1,
        AbortSignal, fetch: () => response, authMessages: [],
        showAuth(message) { this.authMessages.push(message); }
    });
    // The production helper calls showAuth as a plain function.
    context.showAuth = message => context.authMessages.push(message);
    loadFunction("request", context);
    return { context, deliver };
}
for (const status of [200, 401]) {
    test(`a late ${status} reminder response cannot affect a newly signed-in account`, async () => {
        const { context, deliver } = requestContext();
        const pending = vm.runInContext("request()", context);
        context.currentUser = { id: 2 };
        context.authGeneration++;
        deliver(new Response(JSON.stringify(status === 200 ? [{ id: 9, user_id: 1 }] : { error: "Expired old session" }), { status }));
        await assert.rejects(pending, error => error.staleSession === true);
        assert.deepEqual(context.authMessages, [], "a stale response must not sign out the new account");
    });
}
test("an expired current session still prompts for login", async () => {
    const { context, deliver } = requestContext();
    const pending = vm.runInContext("request()", context);
    deliver(new Response(JSON.stringify({ error: "Expired session" }), { status: 401 }));
    await assert.rejects(pending, error => error.status === 401);
    assert.equal(context.authMessages.length, 1);
});
// Capture form actions so delayed responses can be tested.
function settingsSubmissionContext(formId) {
    const handlers = new Map(), elements = new Map(), events = [];
    function element(id) {
        if (!elements.has(id))
            elements.set(id, {
                value: id === "alarmVolume" ? "70" : "test value",
                addEventListener(type, handler) { handlers.set(`${id}:${type}`, handler); },
                reset() { events.push(["reset", id]); }
            });
        return elements.get(id);
    }
    let deliver, fail;
    const response = new Promise((resolve, reject) => { deliver = resolve; fail = reject; });
    const context = vm.createContext({
        $: element, currentUser: { id: 1 }, authGeneration: 1,
        settingsBusy: false, avatarReading: false, draftAvatar: null,
        stopPreview() { }, categoryKey: () => "reminderCategories:1",
        localStorage: { removeItem: key => events.push(["removeItem", key]) },
        request: () => response,
        settingsMessage: (...args) => events.push(["message", ...args]),
        applyAccount: user => events.push(["applyAccount", user]),
        showAuth: message => events.push(["showAuth", message])
    });
    context.setSettingsBusy = busy => { context.settingsBusy = busy; events.push(["busy", busy]); };
    const start = source.indexOf(`$("${formId}").addEventListener("submit"`);
    assert.notEqual(start, -1);
    const end = source.indexOf("\n});", start);
    vm.runInContext(source.slice(start, end + 4), context);
    return { context, events, submit: handlers.get(`${formId}:submit`), deliver, fail };
}
for (const formId of ["settingsForm", "passwordForm", "deleteAccountForm"]) {
    for (const lateResult of ["success", "error"]) {
        test(`late ${formId} ${lateResult} leaves the new account's settings untouched`, async () => {
            const { context, events, submit, deliver, fail } = settingsSubmissionContext(formId);
            const pending = submit({ preventDefault() { } });
            assert.equal(context.settingsBusy, true);
            events.length = 0;
            context.authGeneration++;
            context.currentUser = { id: 2 };
            // A new account's operation may already be pending by this point.
            context.settingsBusy = true;
            if (lateResult === "success")
                deliver({ user: { id: 1, name: "Old account" } });
            else
                fail(Object.assign(new Error("Old request expired"), { staleSession: true }));
            await pending;
            assert.deepEqual(events, []);
            assert.equal(context.settingsBusy, true, "an old completion must not unlock a new pending operation");
        });
    }
}
// Set up an active alarm and simulate a server update.
function alarmRefreshContext(serverRow) {
    const now = Date.UTC(2030, 0, 10, 12);
    class ClockDate extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    const old = { id: 8, user_id: 1, title: "Original title", notes: "Original notes", date: "2030-01-10", time: "09:00", priority: "High", category: "Work", completed: 0, revision: 1, snooze_until: now - 60000 };
    const elements = new Map(), activity = { sound: true, stopped: 0, closed: 0, opened: 0, requests: [] };
    const current = { ...old, revision: 2, ...serverRow(now) };
    const context = vm.createContext({
        Date: ClockDate, currentUser: { id: 1 }, authGeneration: 1,
        authBusy: false, mutationBusy: false, alarmBusy: false, loading: false,
        settingsBusy: false, sessionRefreshBusy: false, settingsDialog: { open: false },
        reminders: [old], activeAlarm: old, priorities: ["High", "Medium", "Low"],
        priority: r => r.priority, dueLabel: r => String(r.snooze_until),
        document: { title: "Reminder due" },
        $: id => { if (!elements.has(id))
            elements.set(id, { textContent: "" }); return elements.get(id); },
        alarmDialog: { open: true, close() { this.open = false; activity.closed++; }, showModal() { this.open = true; activity.opened++; } },
        updateNextReminder() { }, updateStats() { }, renderReminders() { }, refreshDashboard() { }, applyAccount() { },
        updateSoundStatus() { }, stopPreview() { },
        startAlarmSound() { activity.sound = true; },
        stopAlarmSound() { activity.sound = false; activity.stopped++; },
        request: async (path = "/api/reminders") => {
            activity.requests.push(path);
            return path === "/api/auth/session" ? { user: { id: 1 } } : [current];
        },
        status(message) { assert.fail(message); }, showAuth(message) { assert.fail(message); }
    });
    for (const name of ["localDate", "dueTime", "dueReminders", "closeAlarm", "updateAlarmDetails", "checkAlarms", "loadReminders", "refreshSession"])
        loadFunction(name, context);
    context.lastDay = vm.runInContext("localDate()", context);
    return { context, elements, activity, current };
}
for (const [action, update] of [
    ["completed", () => ({ completed: 1, snooze_until: null })],
    ["snoozed", now => ({ snooze_until: now + 300000 })]
]) {
    test(`refreshing an active alarm ${action} elsewhere closes the dialog and stops sound`, async () => {
        const { context, activity, current } = alarmRefreshContext(update);
        await vm.runInContext("refreshSession()", context);
        assert.deepEqual(activity.requests, ["/api/auth/session", "/api/reminders"]);
        assert.equal(context.reminders[0], current);
        assert.equal(context.activeAlarm, null);
        assert.equal(context.alarmDialog.open, false);
        assert.equal(activity.sound, false);
        assert.equal(activity.stopped, 1);
        assert.equal(activity.closed, 1);
        assert.equal(context.loading, false);
        assert.equal(context.sessionRefreshBusy, false);
    });
}
test("refreshing edited active alarm details shows the same revision that its action will use", async () => {
    const { context, elements, activity, current } = alarmRefreshContext(() => ({ title: "Updated title", notes: "Updated notes", priority: "Low" }));
    await vm.runInContext("refreshSession()", context);
    assert.equal(context.activeAlarm, current);
    assert.equal(context.activeAlarm.revision, 2);
    assert.equal(elements.get("alarmTitle").textContent, "Updated title");
    assert.equal(elements.get("alarmNotes").textContent, "Updated notes");
    assert.match(elements.get("alarmWhen").textContent, /Low priority/);
    assert.equal(context.alarmDialog.open, true);
    assert.equal(activity.sound, true);
    assert.equal(activity.closed, 0, "updating the same alarm does not need to close the dialog");
    assert.equal(activity.opened, 0);
});
test("a previous account's late reminder load cannot unlock a newer account's loading state", async () => {
    let deliver;
    const response = new Promise(resolve => { deliver = resolve; });
    const events = [];
    const context = vm.createContext({
        currentUser: { id: 1 }, authGeneration: 1, loading: false, mutationBusy: false, alarmBusy: false,
        reminders: [], request: () => response,
        refreshDashboard: () => events.push("render"), checkAlarms: () => events.push("checkAlarms"),
        status: () => events.push("status")
    });
    loadFunction("loadReminders", context);
    const pending = vm.runInContext("loadReminders()", context);
    assert.equal(context.loading, true);
    context.authGeneration++;
    context.currentUser = { id: 2 };
    const newRows = [{ id: 12, user_id: 2 }];
    context.reminders = newRows;
    // The new account already has an independent request in progress.
    context.loading = true;
    deliver([{ id: 8, user_id: 1 }]);
    await pending;
    assert.equal(context.reminders, newRows);
    assert.equal(context.loading, true);
    assert.deepEqual(events, []);
});
// Record messages sent to other browser tabs.
function notificationContext() {
    const state = requestContext();
    state.context.changeChannel = { postMessage: value => state.notifications.push(value) };
    state.notifications = [];
    loadFunction("notifyChanges", state.context);
    return state;
}
test("a successful write notifies other tabs only after the current response body is accepted", async () => {
    const { context, deliver, notifications } = notificationContext();
    let parseBody;
    const body = new Promise(resolve => { parseBody = resolve; });
    const saved = { id: 8, user_id: 1, revision: 1 };
    const pending = vm.runInContext("request('/api/reminders', 'POST', {title:'Reminder'})", context);
    deliver({ ok: true, status: 201, json: () => body });
    await Promise.resolve();
    assert.deepEqual(notifications, [], "receiving headers alone is not a successful write response");
    parseBody(saved);
    assert.equal(await pending, saved);
    assert.deepEqual(notifications, ["refresh"]);
});
test("a read response does not broadcast a write notice", async () => {
    const { context, deliver, notifications } = notificationContext();
    const pending = vm.runInContext("request()", context);
    deliver(new Response("[]", { status: 200 }));
    assert.deepEqual(await pending, []);
    assert.deepEqual(notifications, []);
});
test("an account change while parsing a write response suppresses the old tab notification", async () => {
    const { context, deliver, notifications } = notificationContext();
    let parseBody;
    const body = new Promise(resolve => { parseBody = resolve; });
    const pending = vm.runInContext("request('/api/reminders', 'POST', {title:'Reminder'})", context);
    deliver({ ok: true, status: 201, json: () => body });
    await Promise.resolve();
    context.authGeneration++;
    context.currentUser = { id: 2 };
    parseBody({ id: 8, user_id: 1 });
    await assert.rejects(pending, error => error.staleSession === true);
    assert.deepEqual(notifications, []);
});
