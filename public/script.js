// Short helper for finding an HTML element by its ID.
const $ = id => document.getElementById(id);
const API_URL = "/api/reminders";
const reminderForm = $("reminderForm");
const reminderList = $("reminderList");
const reminderModal = $("reminderModal");
const alarmDialog = $("alarmDialog");
const priorities = ["High", "Medium", "Low"];
const defaultCategories = ["Work", "Personal", "Study", "Health"];
// Keep the current reminders, selected view and alarm state in memory.
let reminders = [];
let customCategories = [];
let view = "all";
let calendarDate = localDate();
let calendarMonth = calendarDate.slice(0, 7);
let activeAlarm = null;
let alarmBusy = false;
let loading = false;
let mutationBusy = false;
let audioContext = null;
let alarmSource = null;
let lastDay = "";
// Keep track of the signed-in user and ignore work from an old session.
let currentUser = null;
let authBusy = false;
let authMode = "login";
let authGeneration = 0;
let sessionRefreshBusy = false;
// Track the settings form, image upload and sound preview.
const settingsDialog = $("settingsDialog");
let settingsBusy = false, draftAvatar = null, avatarReading = false, avatarGeneration = 0;
let previewSource = null, previewTimeout = null, previewGeneration = 0;
// Store custom categories separately for each user in this browser.
function categoryKey() { return `reminderCategories:${currentUser?.id}`; }
let statusTimeout;
// Show a message on the dashboard and optionally clear it after four seconds.
function status(message, temporary = false) {
    clearTimeout(statusTimeout);
    $("appStatus").textContent = message;
    if (temporary)
        statusTimeout = setTimeout(() => { $("appStatus").textContent = ""; }, 4000);
}
// Build a date using local time, not UTC.
function localDate(date = new Date()) {
    return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
// Use the snoozed time when available, otherwise use the original date and time.
function dueTime(r) {
    return r.snooze_until ?? new Date(`${r.date}T${r.time}`).getTime();
}
// Find the day on which a reminder is now due.
function dueDay(r) { return r.snooze_until != null ? localDate(new Date(r.snooze_until)) : r.date; }
// Use Medium priority if the saved value is not recognised.
function priority(r) { return priorities.includes(r.priority) ? r.priority : "Medium"; }
// Use Personal if no category was saved.
function category(r) { return r.category || "Personal"; }
// Format the due time for display.
function dueLabel(r) {
    return new Date(dueTime(r)).toLocaleString([], { dateStyle: "medium", timeStyle: "short", ...(r.snooze_until != null ? { timeStyle: "medium" } : {}) });
}
// Send a request to the server and handle errors or changes in login.
async function request(path = API_URL, method = "GET", body) {
    const generation = authGeneration, userId = currentUser?.id;
    const protectedRequest = path.startsWith(API_URL) || ["/api/auth/profile", "/api/auth/password", "/api/auth/delete"].includes(path);
    const sessionChanged = () => generation !== authGeneration || userId !== currentUser?.id;
    const stale = () => Object.assign(new Error("The signed-in account changed. Please retry."), { staleSession: true });
    try {
        const response = await fetch(path, {
            method, cache: "no-store", signal: AbortSignal.timeout(10000),
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            headers: {
                ...(body === undefined ? {} : { "Content-Type": "application/json" }),
                ...(protectedRequest && userId != null ? { "X-Reminder-User": String(userId) } : {})
            }
        });
        if (sessionChanged())
            throw stale();
        let data;
        try {
            data = await response.json();
        }
        catch {
            throw new Error("The server returned an unexpected response. Please try again.");
        }
        if (sessionChanged())
            throw stale();
        if (!response.ok) {
            const error = Object.assign(new Error(data?.error || "Request failed."), { status: response.status });
            if (response.status === 401 && protectedRequest)
                showAuth("Your session ended. Please log in again.");
            throw error;
        }
        if (method !== "GET")
            notifyChanges();
        return data;
    }
    catch (error) {
        if (sessionChanged())
            error.staleSession = true;
        if (error.name === "TimeoutError")
            error.message = "The server took too long to respond. Please try again.";
        throw error;
    }
}
// Replace or add a reminder in the list, but ignore older versions.
function upsert(r) {
    if (!currentUser || r.user_id !== currentUser.id)
        return;
    const current = reminders.find(item => item.id === r.id);
    if (current && current.revision > r.revision)
        return;
    reminders = reminders.filter(item => item.id !== r.id);
    reminders.push(r);
    refreshDashboard();
}
// Show today's nearest reminder, or the next future reminder if none are due today.
// Calculate the countdown from the clock so delayed timer updates do not cause drift.
function updateNextReminder(now = Date.now()) {
    const panel = $("nextReminderPanel");
    panel.hidden = view !== "all";
    if (panel.hidden)
        return;
    const today = localDate(new Date(now));
    const pending = reminders.filter(r => !r.completed && Number.isFinite(dueTime(r)))
        .sort((a, b) => dueTime(a) - dueTime(b) || priorities.indexOf(priority(a)) - priorities.indexOf(priority(b)) || a.id - b.id);
    const todayReminder = pending.find(r => dueDay(r) === today);
    const next = todayReminder || pending.find(r => dueTime(r) > now) || pending[0];
    const mode = todayReminder ? "today" : !next ? "empty" : dueTime(next) <= now ? "overdue" : "upcoming";
    const setText = (id, value) => {
        const element = $(id);
        if (element.textContent !== value)
            element.textContent = value;
    };
    panel.dataset.mode = mode;
    $("nextReminderTimer").hidden = mode !== "today";
    setText("nextReminderLabel", { today: "Next alarm today", upcoming: "Next reminder", overdue: "Overdue reminder", empty: "Next reminder" }[mode]);
    setText("nextReminderTitle", next ? next.title : "You're all caught up");
    setText("nextReminderWhen", next ? `${next.snooze_until != null ? "Snoozed until " : ""}${dueLabel(next)} · ${priority(next)} priority · ${category(next)}` : "No pending reminders. Add one whenever you need it.");
    if (mode === "today") {
        const remaining = Math.max(0, Math.ceil((dueTime(next) - now) / 1000));
        const hours = Math.floor(remaining / 3600);
        const minutes = Math.floor(remaining / 60) % 60;
        const seconds = remaining % 60;
        setText("nextReminderCountdown", [hours, minutes, seconds].map(n => String(n).padStart(2, "0")).join(":"));
        setText("nextReminderTimerLabel", remaining > 0 ? "Hours : minutes : seconds" : "Due now");
    }
    else {
        setText("nextReminderCountdown", "");
    }
}
// Dashboard filters, grouping, statistics and category navigation.
// Build the category menu using default, custom and saved categories.
function refreshCategories() {
    const categories = [...new Set([...defaultCategories, ...customCategories, ...reminders.map(category)])];
    const select = $("reminderCategory");
    const selected = select.value;
    select.replaceChildren(...categories.map(name => new Option(name, name, name === "Personal")));
    select.value = categories.includes(selected) ? selected : "Personal";
    $("categoryList").replaceChildren(...categories.map(name => {
        const a = document.createElement("a");
        a.href = "#";
        a.className = "nav-link category-link";
        a.dataset.filter = `category:${name}`;
        const dot = document.createElement("span");
        dot.className = `category-dot ${defaultCategories.includes(name) ? name.toLowerCase() : "custom-category"}`;
        a.append(dot, document.createTextNode(name));
        return a;
    }));
}
// Count reminders for each dashboard statistics card.
function updateStats() {
    const today = localDate();
    lastDay = today;
    $("currentDate").textContent = new Date().toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    $("totalCount").textContent = reminders.length;
    $("todayCount").textContent = reminders.filter(r => !r.completed && dueDay(r) === today).length;
    $("upcomingCount").textContent = reminders.filter(r => !r.completed && dueDay(r) > today).length;
    $("completedCount").textContent = reminders.filter(r => r.completed).length;
}
// Refresh the category menu, counters and reminder list.
function refreshDashboard() {
    refreshCategories();
    updateStats();
    renderReminders();
}
// Show reminders for the selected section, search, filters and sorting.
function renderReminders() {
    updateNextReminder();
    const isCalendar = view === "calendar";
    $("calendarSection").hidden = !isCalendar;
    $("listSection").hidden = isCalendar;
    $("dashboardStats").hidden = isCalendar;
    $("pageTitle").textContent = isCalendar ? "Calendar" : "My Dashboard";
    document.querySelectorAll(".nav-link[data-filter]").forEach(a => {
        const selected = a.dataset.filter === view;
        a.classList.toggle("active", selected);
        if (selected)
            a.setAttribute("aria-current", "page");
        else
            a.removeAttribute("aria-current");
    });
    if (isCalendar) {
        reminderList.replaceChildren();
        renderCalendar();
        return;
    }
    $("calendarDays").replaceChildren();
    $("calendarReminders").replaceChildren();
    const today = localDate();
    const query = $("searchInput").value.trim().toLowerCase();
    const selectedPriority = $("priorityFilter").value;
    const sort = $("sortFilter").value;
    const group = $("groupFilter").value;
    const labels = { all: "All Reminders", today: "Today's Reminders", upcoming: "Upcoming Reminders", completed: "Completed Reminders" };
    $("sectionTitle").textContent = labels[view] || view.slice(9) + " Reminders";
    const rows = reminders.filter(r => {
        // Completed reminders belong exclusively to the Completed section.
        if (Boolean(r.completed) !== (view === "completed"))
            return false;
        if (view === "today" && dueDay(r) !== today)
            return false;
        if (view === "upcoming" && dueDay(r) <= today)
            return false;
        if (view.startsWith("category:") && category(r) !== view.slice(9))
            return false;
        if (selectedPriority !== "all" && priority(r) !== selectedPriority)
            return false;
        return [r.title, r.notes, category(r), priority(r)].some(value => String(value ?? "").toLowerCase().includes(query));
    });
    const comparePriority = (a, b) => priorities.indexOf(priority(a)) - priorities.indexOf(priority(b));
    rows.sort((a, b) => {
        const dateOrder = dueTime(a) - dueTime(b) || a.id - b.id;
        if (sort === "priority-desc")
            return comparePriority(a, b) || dateOrder;
        if (sort === "priority-asc")
            return -comparePriority(a, b) || dateOrder;
        return sort === "date-desc" ? -dateOrder : dateOrder;
    });
    reminderList.replaceChildren();
    if (!rows.length) {
        const empty = document.createElement("p");
        empty.className = "empty-state";
        empty.textContent = "No reminders match this view.";
        reminderList.append(empty);
        return;
    }
    if (group === "none") {
        rows.forEach(r => reminderList.append(displayReminder(r)));
        return;
    }
    const groups = new Map();
    for (const r of rows) {
        const key = group === "priority" ? priority(r) : category(r);
        if (!groups.has(key))
            groups.set(key, []);
        groups.get(key).push(r);
    }
    const keys = group === "priority"
        ? (sort === "priority-asc" ? [...priorities].reverse() : priorities).filter(key => groups.has(key))
        : [...groups.keys()].sort((a, b) => a.localeCompare(b));
    for (const key of keys) {
        const section = document.createElement("section");
        section.className = "reminder-group";
        const heading = document.createElement("h3");
        heading.className = "group-heading";
        const count = document.createElement("span");
        count.className = "group-count";
        count.textContent = `${groups.get(key).length} reminder(s)`;
        heading.append(document.createTextNode(group === "priority" ? `${key} Priority` : key), count);
        section.append(heading, ...groups.get(key).map(displayReminder));
        reminderList.append(section);
    }
}
// Use local dates and count snoozed reminders on their new due day.
// Return the calendar to the current date.
function resetCalendar() {
    calendarDate = localDate();
    calendarMonth = calendarDate.slice(0, 7);
}
// Build the month grid, count pending reminders and show the selected day.
function renderCalendar() {
    const days = $("calendarDays");
    const focusedDate = days.contains(document.activeElement) ? document.activeElement.dataset.date : null;
    const monthStart = new Date(`${calendarMonth}-01T12:00:00`);
    const today = localDate();
    const grouped = new Map();
    for (const r of reminders) {
        if (r.completed)
            continue;
        const date = dueDay(r);
        if (!grouped.has(date))
            grouped.set(date, []);
        grouped.get(date).push(r);
    }
    $("calendarMonth").textContent = monthStart.toLocaleDateString([], { month: "long", year: "numeric" });
    const firstColumn = (monthStart.getDay() + 6) % 7;
    const lastDate = new Date(monthStart);
    lastDate.setMonth(lastDate.getMonth() + 1, 0);
    const daysInMonth = lastDate.getDate();
    $("calendarPrev").disabled = calendarMonth === "0001-01";
    $("calendarNext").disabled = calendarMonth === "9999-12";
    const cells = [];
    for (let i = 0; i < firstColumn; i++) {
        const blank = document.createElement("span");
        blank.className = "calendar-blank";
        blank.setAttribute("aria-hidden", "true");
        cells.push(blank);
    }
    for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(monthStart);
        date.setDate(day);
        const key = localDate(date), count = grouped.get(key)?.length || 0;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "calendar-day";
        button.dataset.date = key;
        button.dataset.count = String(count);
        button.classList.toggle("has-reminders", count > 0);
        button.classList.toggle("is-today", key === today);
        button.classList.toggle("is-selected", key === calendarDate);
        button.setAttribute("aria-pressed", String(key === calendarDate));
        if (key === today)
            button.setAttribute("aria-current", "date");
        button.setAttribute("aria-label", `${date.toLocaleDateString([], { dateStyle: "full" })}, ${count} ${count === 1 ? "reminder" : "reminders"}`);
        const number = document.createElement("span");
        number.className = "calendar-day-number";
        number.textContent = day;
        button.append(number);
        if (count) {
            const badge = document.createElement("span");
            badge.className = "calendar-day-count";
            badge.textContent = count;
            button.append(badge);
        }
        cells.push(button);
    }
    days.replaceChildren(...cells);
    if (focusedDate)
        days.querySelector(`[data-date="${focusedDate}"]`)?.focus({ preventScroll: true });
    const selected = new Date(`${calendarDate}T12:00:00`);
    $("calendarDateTitle").textContent = selected.toLocaleDateString([], { dateStyle: "full" });
    const rows = (grouped.get(calendarDate) || []).sort((a, b) => dueTime(a) - dueTime(b) || priorities.indexOf(priority(a)) - priorities.indexOf(priority(b)) || a.id - b.id);
    $("calendarDateCount").textContent = `${rows.length} ${rows.length === 1 ? "pending reminder" : "pending reminders"}`;
    const list = $("calendarReminders");
    if (rows.length)
        list.replaceChildren(...rows.map(displayReminder));
    else {
        const empty = document.createElement("p");
        empty.className = "empty-state";
        empty.textContent = "No reminders for this day. Enjoy your free time!";
        list.replaceChildren(empty);
    }
}
// Move to another month while keeping the selected date valid.
function moveCalendarMonth(offset) {
    const date = new Date(`${calendarMonth}-01T12:00:00`);
    date.setMonth(date.getMonth() + offset);
    if (date.getFullYear() < 1 || date.getFullYear() > 9999)
        return;
    calendarMonth = localDate(date).slice(0, 7);
    calendarDate = calendarMonth + "-01";
    renderCalendar();
}
$("calendarPrev").addEventListener("click", () => moveCalendarMonth(-1));
$("calendarNext").addEventListener("click", () => moveCalendarMonth(1));
$("calendarToday").addEventListener("click", () => { resetCalendar(); renderCalendar(); });
$("calendarDays").addEventListener("click", event => {
    const button = event.target.closest("button[data-date]");
    if (button) {
        calendarDate = button.dataset.date;
        renderCalendar();
    }
});
$("calendarAdd").addEventListener("click", () => $("newReminderBtn").click());
// Create a reminder card using textContent so user text is not treated as HTML.
function displayReminder(r) {
    const card = document.createElement("article");
    card.className = "reminder-card" + (r.completed ? " completed" : "");
    card.dataset.priority = priority(r);
    card.dataset.id = r.id;
    const info = document.createElement("div");
    info.className = "reminder-info";
    const title = document.createElement("h3");
    title.textContent = r.title;
    const notes = document.createElement("p");
    notes.textContent = r.notes || "";
    const meta = document.createElement("div");
    meta.className = "reminder-meta";
    for (const [label, css] of [
        [`📅 ${r.date}`, ""], [`⏰ ${r.time}`, ""],
        [`${priority(r)} Priority`, `priority ${priority(r)}`], [category(r), ""],
        ...(r.completed ? [["Completed", "reminder-state"]] : r.snooze_until != null ? [[`Snoozed until ${dueLabel(r)}`, "reminder-state"]] : [])
    ]) {
        const span = document.createElement("span");
        span.textContent = label;
        span.className = css;
        meta.append(span);
    }
    info.append(title, notes, meta);
    const actions = document.createElement("div");
    actions.className = "reminder-actions";
    for (const action of ["edit", "delete"]) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.action = action;
        button.dataset.id = r.id;
        button.textContent = action === "edit" ? (r.completed ? "Edit / re-arm" : "Edit") : "Delete";
        if (action === "delete")
            button.className = "delete-btn";
        actions.append(button);
    }
    card.append(info, actions);
    return card;
}
// Refresh the displayed list when search or filter controls change.
for (const id of ["priorityFilter", "sortFilter", "groupFilter"])
    $(id).addEventListener("change", renderReminders);
$("searchInput").addEventListener("input", renderReminders);
// Change the current section when a sidebar link is clicked.
$("sidebar").addEventListener("click", event => {
    const link = event.target.closest("a[data-filter]");
    if (!link)
        return;
    event.preventDefault();
    view = link.dataset.filter;
    renderReminders();
    $("sidebar").classList.remove("open");
    $("menuToggle").setAttribute("aria-expanded", "false");
});
// Open or close the sidebar on small screens.
$("menuToggle").addEventListener("click", () => {
    $("menuToggle").setAttribute("aria-expanded", String($("sidebar").classList.toggle("open")));
});
// Dialogs keep keyboard focus inside the form until it closes.
// Close the reminder form unless a save is still running.
function closeReminderEditor(force = false) {
    if (mutationBusy && !force)
        return;
    if (reminderModal.open)
        reminderModal.close();
}
// Close the category form.
function closeCategoryEditor() {
    if ($("categoryModal").open)
        $("categoryModal").close();
}
$("addCategoryBtn").addEventListener("click", () => {
    if (!currentUser)
        return;
    $("categoryForm").reset();
    $("categoryError").textContent = "";
    $("categoryModal").showModal();
    $("categoryName").focus();
});
for (const id of ["closeCategoryModal", "cancelCategory"])
    $(id).addEventListener("click", closeCategoryEditor);
$("categoryForm").addEventListener("input", () => { $("categoryError").textContent = ""; });
// Validate and save a new category for the current user.
$("categoryForm").addEventListener("submit", event => {
    event.preventDefault();
    if (!currentUser)
        return;
    const name = $("categoryName").value.trim();
    if (!name || name.length > 80) {
        $("categoryError").textContent = "Enter a category name of 1 to 80 characters.";
        return;
    }
    const exists = [...defaultCategories, ...customCategories, ...reminders.map(category)].some(c => c.toLowerCase() === name.toLowerCase());
    if (exists) {
        $("categoryError").textContent = "This category already exists.";
        return;
    }
    customCategories.push(name);
    try {
        localStorage.setItem(categoryKey(), JSON.stringify(customCategories));
    }
    catch { /* Optional storage. */ }
    closeCategoryEditor();
    refreshDashboard();
    status(`Category ${name} added.`);
});
// Keep the original version number so an old form cannot overwrite a newer edit.
// Open an empty reminder form, using the selected calendar date if needed.
$("newReminderBtn").addEventListener("click", () => {
    if (!currentUser || mutationBusy)
        return;
    reminderForm.reset();
    $("reminderId").value = $("reminderRevision").value = "";
    $("reminderError").textContent = "";
    $("modalTitle").textContent = "New Reminder";
    $("reminderDate").value = view === "calendar" ? calendarDate : localDate();
    if (!reminderModal.open)
        reminderModal.showModal();
    $("reminderTitle").focus();
});
for (const id of ["closeReminderModal", "cancelReminder"])
    $(id).addEventListener("click", () => closeReminderEditor());
reminderModal.addEventListener("cancel", event => {
    if (mutationBusy)
        event.preventDefault();
});
reminderForm.addEventListener("input", () => { $("reminderError").textContent = ""; });
// Send card button clicks to the edit or delete function.
function handleReminderAction(event) {
    const button = event.target.closest("button[data-action]");
    if (!button || mutationBusy || loading)
        return;
    const id = Number(button.dataset.id);
    if (button.dataset.action === "edit")
        editReminder(id);
    if (button.dataset.action === "delete")
        void deleteReminder(id);
}
reminderList.addEventListener("click", handleReminderAction);
$("calendarReminders").addEventListener("click", handleReminderAction);
// Fill the form with the saved reminder and its version number.
function editReminder(id) {
    const r = reminders.find(r => r.id === id);
    if (!r)
        return;
    $("reminderId").value = r.id;
    $("reminderRevision").value = r.revision;
    $("reminderError").textContent = "";
    $("reminderTitle").value = r.title;
    $("reminderNotes").value = r.notes || "";
    $("reminderDate").value = r.date;
    $("reminderTime").value = r.time;
    $("reminderPriority").value = priority(r);
    $("reminderCategory").value = category(r);
    $("modalTitle").textContent = "Edit Reminder";
    if (!reminderModal.open)
        reminderModal.showModal();
    $("reminderTitle").focus();
}
// Reject invalid dates and times, including a missing hour when clocks change.
function validLocalReminderTime(date, time) {
    const parsed = new Date(`${date}T${time}`);
    return Number.isFinite(parsed.getTime()) && localDate(parsed) === date &&
        `${String(parsed.getHours()).padStart(2, "0")}:${String(parsed.getMinutes()).padStart(2, "0")}` === time;
}
// Validate the form and send a create or update request to the server.
reminderForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!currentUser || mutationBusy || loading)
        return;
    const generation = authGeneration;
    const id = $("reminderId").value;
    const r = {
        title: $("reminderTitle").value.trim(), notes: $("reminderNotes").value,
        date: $("reminderDate").value, time: $("reminderTime").value,
        priority: $("reminderPriority").value, category: $("reminderCategory").value,
        ...(id ? { revision: Number($("reminderRevision").value) } : {})
    };
    if (!r.title) {
        $("reminderError").textContent = "Enter a reminder title.";
        return;
    }
    if (r.title.length > 200 || r.notes.length > 10000 || r.category.length > 80) {
        $("reminderError").textContent = "Use a title up to 200 characters, notes up to 10,000, and a category up to 80.";
        return;
    }
    if (!validLocalReminderTime(r.date, r.time)) {
        $("reminderError").textContent = "Choose a valid local date and time. This time may not exist when the clocks change.";
        return;
    }
    void enableSound();
    mutationBusy = true;
    const save = reminderForm.querySelector('button[type="submit"]');
    save.disabled = true;
    $("reminderError").textContent = "";
    let changedElsewhere = false;
    try {
        const saved = await request(id ? `${API_URL}/${id}` : API_URL, id ? "PUT" : "POST", r);
        if (generation !== authGeneration)
            return;
        closeReminderEditor(true);
        reminderForm.reset();
        $("reminderId").value = $("reminderRevision").value = "";
        upsert(saved);
        status(id ? "Reminder updated." : "Reminder saved.");
    }
    catch (e) {
        if (generation === authGeneration && !e.staleSession) {
            changedElsewhere = e.status === 404 || e.status === 409;
            $("reminderError").textContent = changedElsewhere
                ? "This reminder was changed or deleted in another tab. Your draft has not been saved. Close this form and reopen the reminder to use its latest version."
                : `Could not save reminder: ${e.message}`;
        }
    }
    finally {
        if (generation === authGeneration) {
            mutationBusy = false;
            save.disabled = false;
            if (changedElsewhere)
                await loadReminders();
            checkAlarms();
        }
    }
});
// Confirm deletion, then remove the reminder using its saved version.
async function deleteReminder(id) {
    const r = reminders.find(item => item.id === id);
    if (!r || !confirm("Are you sure you want to delete this reminder?"))
        return;
    const generation = authGeneration;
    mutationBusy = true;
    let changedElsewhere = false;
    try {
        await request(`${API_URL}/${id}?revision=${r.revision}`, "DELETE");
        if (generation !== authGeneration)
            return;
        reminders = reminders.filter(item => item.id !== id);
        refreshDashboard();
        status("Reminder deleted.");
    }
    catch (e) {
        if (generation === authGeneration && !e.staleSession) {
            changedElsewhere = e.status === 404 || e.status === 409;
            status(changedElsewhere ? "This reminder changed in another tab. Review the refreshed version before deleting." : `Could not delete reminder: ${e.message}`);
        }
    }
    finally {
        if (generation === authGeneration) {
            mutationBusy = false;
            if (changedElsewhere)
                await loadReminders();
            checkAlarms();
        }
    }
}
// Alarm sounds are generated in the browser without external audio files.
// Check whether the browser allows audio to play.
function soundReady() { return audioContext?.state === "running"; }
// Update the sound controls shown in the alarm popup.
function updateSoundStatus() {
    const muted = currentUser?.alarm_volume === 0;
    const ready = soundReady();
    $("alarmSoundHint").textContent = muted ? "Alarm volume is muted in account settings." : ready ? "Alarm sound enabled" : "Sound is blocked or unavailable. Enable sound to hear the alarm.";
    $("alarmEnableSound").hidden = ready || muted;
}
// Generate the selected alarm tone and volume without an audio file.
function makeSound(tone = currentUser?.alarm_sound || "classic", volume = currentUser?.alarm_volume ?? 70, loop = true) {
    const patterns = {
        classic: [[740, 990, 740], 0.38, 0.24, 2.4],
        gentle: [[523.25, 659.25, 783.99, 659.25], 0.38, 0.34, 2.8],
        digital: [[880, 1100, 880, 1100], 0.22, 0.15, 1.8],
        chime: [[784, 587.33, 523.25], 0.50, 0.46, 3.0]
    };
    const [notes, spacing, length, duration] = patterns[tone] || patterns.classic;
    const rate = audioContext.sampleRate;
    const buffer = audioContext.createBuffer(1, Math.floor(rate * duration), rate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
        const t = i / rate, pulse = Math.floor(t / spacing), phase = t - pulse * spacing;
        if (pulse < notes.length && phase < length) {
            const envelope = Math.min(1, phase / 0.018, (length - phase) / (tone === "classic" || tone === "digital" ? 0.035 : 0.19));
            samples[i] = 0.43 * volume / 100 * envelope * Math.sin(2 * Math.PI * notes[pulse] * phase);
        }
    }
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(audioContext.destination);
    source.onended = () => source.disconnect();
    source.start();
    return source;
}
// Stop and disconnect an audio source safely.
function stopSource(source) {
    if (source) {
        try {
            source.stop();
        }
        catch { /* Already stopped. */ }
        source.disconnect();
    }
}
// Start the repeating sound for the active alarm.
function startAlarmSound() {
    if (!soundReady() || alarmSource || !activeAlarm || currentUser?.alarm_volume === 0)
        return;
    alarmSource = makeSound();
}
// Stop the current alarm sound and clear its reference.
function stopAlarmSound() { stopSource(alarmSource); alarmSource = null; }
// Ask the browser to start or resume audio.
async function enableSound() {
    try {
        if (!audioContext || audioContext.state === "closed") {
            const Audio = window.AudioContext || window.webkitAudioContext;
            if (!Audio)
                throw new Error("Web Audio unsupported");
            audioContext = new Audio();
            audioContext.onstatechange = () => {
                updateSoundStatus(); if (soundReady())
                    startAlarmSound();
            };
        }
        if (!soundReady())
            await audioContext.resume();
        if (activeAlarm)
            startAlarmSound();
    }
    catch { /* Visual alarm remains usable when sound is blocked. */ }
    updateSoundStatus();
}
// Enable sound after a normal click or key press. If blocked, the alarm popup offers a fallback.
function unlockAudio(event) {
    if (event.isTrusted && !soundReady())
        void enableSound();
}
document.addEventListener("click", unlockAudio, true);
document.addEventListener("keydown", unlockAudio, true);
// Compare the actual due time with the current clock. Overdue reminders stay pending.
// Find pending reminders whose due time has passed.
function dueReminders() {
    return reminders.filter(r => !r.completed && Number.isFinite(dueTime(r)) && dueTime(r) <= Date.now())
        .sort((a, b) => dueTime(a) - dueTime(b) || priorities.indexOf(priority(a)) - priorities.indexOf(priority(b)) || a.id - b.id);
}
// Close the alarm popup and stop the sound.
function closeAlarm() {
    stopAlarmSound();
    activeAlarm = null;
    if (alarmDialog.open)
        alarmDialog.close();
    $("alarmError").textContent = "";
    document.title = "Reminder App";
}
// Fill the alarm popup with the current reminder details.
function updateAlarmDetails(due) {
    $("alarmTitle").textContent = activeAlarm.title;
    $("alarmNotes").textContent = activeAlarm.notes || "";
    $("alarmWhen").textContent = `Due: ${dueLabel(activeAlarm)} · ${priority(activeAlarm)} priority`;
    $("alarmQueue").textContent = due.length > 1 ? `${due.length - 1} more due after this reminder` : "";
}
// Update the countdown and show the next due alarm if needed.
function checkAlarms() {
    if (!currentUser)
        return;
    updateNextReminder();
    if (lastDay !== localDate()) {
        updateStats();
        renderReminders();
    }
    if (alarmBusy || mutationBusy || loading)
        return;
    const due = dueReminders();
    if (activeAlarm) {
        const current = due.find(r => r.id === activeAlarm.id);
        if (!current)
            closeAlarm();
        else {
            activeAlarm = current;
            updateAlarmDetails(due);
            startAlarmSound();
            return;
        }
    }
    if (!due.length)
        return;
    stopPreview();
    activeAlarm = due[0];
    updateAlarmDetails(due);
    $("alarmError").textContent = "";
    document.title = "🔔 Reminder due!";
    updateSoundStatus();
    alarmDialog.showModal();
    startAlarmSound();
}
// Do not let Escape silently dismiss a pending alarm.
alarmDialog.addEventListener("cancel", event => event.preventDefault());
// Save the snooze or dismiss action and update the dashboard.
async function resolveAlarm(action) {
    if (!activeAlarm || alarmBusy)
        return;
    const r = activeAlarm, generation = authGeneration;
    alarmBusy = true;
    $("snoozeBtn").disabled = $("dismissBtn").disabled = true;
    stopAlarmSound();
    try {
        const saved = await request(`${API_URL}/${r.id}/alarm`, "PATCH", {
            action, revision: r.revision, date: r.date, time: r.time, snooze_until: r.snooze_until ?? null
        });
        if (generation !== authGeneration)
            return;
        closeAlarm();
        upsert(saved);
        status(action === "snooze" ? `Snoozed until ${dueLabel(saved)}.` : "Reminder dismissed and marked completed.", true);
    }
    catch (e) {
        if (generation !== authGeneration || e.staleSession)
            return;
        if (e.status === 404 || e.status === 409) {
            try {
                const rows = await request();
                if (generation !== authGeneration)
                    return;
                reminders = rows;
                closeAlarm();
                refreshDashboard();
                status("Reminder was changed elsewhere. Dashboard refreshed.");
            }
            catch (refreshError) {
                if (generation === authGeneration && !refreshError.staleSession)
                    $("alarmError").textContent = "Could not refresh reminder. Please retry.";
            }
        }
        else
            $("alarmError").textContent = `Could not ${action}. Please retry: ${e.message}`;
    }
    finally {
        if (generation === authGeneration) {
            alarmBusy = false;
            $("snoozeBtn").disabled = $("dismissBtn").disabled = false;
            checkAlarms();
        }
    }
}
$("snoozeBtn").addEventListener("click", () => void resolveAlarm("snooze"));
$("dismissBtn").addEventListener("click", () => void resolveAlarm("dismiss"));
// Password visibility is local to each field and never stored.
// Switch one password field between hidden and visible text.
function setPasswordVisibility(button, visible) {
    const field = $(button.getAttribute("aria-controls"));
    field.type = visible ? "text" : "password";
    button.dataset.visible = String(visible);
    const label = `${visible ? "Hide" : "Show"} ${button.dataset.passwordLabel}`;
    button.setAttribute("aria-label", label);
    button.title = label;
}
// Hide all password fields in the given form.
function hidePasswords(form) {
    for (const button of form.querySelectorAll(".password-toggle"))
        setPasswordVisibility(button, false);
}
for (const button of document.querySelectorAll(".password-toggle")) {
    button.addEventListener("click", () => setPasswordVisibility(button, button.dataset.visible !== "true"));
}
for (const id of ["authForm", "passwordForm", "deleteAccountForm"]) {
    $(id).addEventListener("reset", () => hidePasswords($(id)));
}
// Account gate. No reminder requests or alarms are started before authentication.
// Switch between the login and registration forms.
function setAuthMode(mode) {
    authMode = mode;
    const register = mode === "register";
    $("loginTab").setAttribute("aria-pressed", String(!register));
    $("registerTab").setAttribute("aria-pressed", String(register));
    $("nameField").hidden = $("confirmField").hidden = !register;
    $("profileName").required = $("confirmPassword").required = register;
    $("profilePassword").minLength = register ? 8 : 1;
    $("passwordHelp").hidden = !register;
    $("profilePassword").autocomplete = register ? "new-password" : "current-password";
    $("authTitle").textContent = register ? "Create your profile" : "Welcome back";
    $("authDescription").textContent = register ? "Create an account to organise your own reminders." : "Log in to access your personal reminders.";
    $("authSubmit").textContent = register ? "Create profile" : "Log in";
    $("authSwitchText").textContent = register ? "Already have an account?" : "New to Remainder?";
    $("authSwitch").textContent = register ? "Log in" : "Create a profile";
    $("authError").textContent = "";
    $("profilePassword").value = $("confirmPassword").value = "";
    hidePasswords($("authForm"));
}
// Clear account data and show the login page.
function showAuth(message = "") {
    authGeneration++;
    currentUser = null;
    loading = mutationBusy = alarmBusy = sessionRefreshBusy = false;
    setSettingsBusy(false);
    reminderForm.querySelector('button[type="submit"]').disabled = false;
    $("snoozeBtn").disabled = $("dismissBtn").disabled = false;
    closeSettings(true);
    reminders = [];
    customCategories = [];
    view = "all";
    resetCalendar();
    closeAlarm();
    closeReminderEditor(true);
    closeCategoryEditor();
    $("reminderError").textContent = $("categoryError").textContent = "";
    $("dashboard").hidden = true;
    $("authLoading").hidden = true;
    $("sidebar").classList.remove("open");
    $("menuToggle").setAttribute("aria-expanded", "false");
    reminderForm.reset();
    $("categoryForm").reset();
    $("authScreen").hidden = false;
    $("authForm").reset();
    setAuthMode("login");
    $("authError").textContent = message;
    $("accountName").textContent = $("accountAvatar").textContent = "";
    $("welcomeName").textContent = "Welcome back!";
    $("searchInput").value = "";
    $("priorityFilter").value = "all";
    $("sortFilter").value = "priority-desc";
    $("groupFilter").value = "priority";
    status("");
    refreshDashboard();
}
// Open the dashboard for the signed-in user and load their reminders.
async function openDashboard(user) {
    currentUser = user;
    authGeneration++;
    reminders = [];
    customCategories = [];
    view = "all";
    resetCalendar();
    try {
        const stored = JSON.parse(localStorage.getItem(categoryKey()) || "[]");
        if (Array.isArray(stored))
            customCategories = [...new Set(stored.filter(c => typeof c === "string" && c.trim()).map(c => c.trim()))];
    }
    catch { /* Optional local category preferences. */ }
    renderAccount(user);
    $("authForm").reset();
    $("authScreen").hidden = true;
    $("authLoading").hidden = true;
    refreshDashboard();
    $("dashboard").hidden = false;
    await loadReminders();
}
// Account settings, scoped to the signed-in user and saved in SQLite.
// Show the profile photo or the first letter of the name.
function renderAvatar(element, name, avatar) {
    element.replaceChildren();
    if (avatar) {
        const img = document.createElement("img");
        img.alt = "";
        img.addEventListener("error", () => {
            if (element.contains(img))
                element.textContent = name.trim().charAt(0).toUpperCase();
        });
        img.src = avatar;
        element.append(img);
    }
    else
        element.textContent = name.trim().charAt(0).toUpperCase();
}
// Update the name, avatar and welcome message in the dashboard.
function renderAccount(user) {
    $("accountName").textContent = user.name;
    renderAvatar($("accountAvatar"), user.name, user.avatar);
    $("welcomeName").textContent = `Welcome back, ${user.name}!`;
}
// Apply updated account details and alarm preferences.
function applyAccount(user) {
    if (!currentUser || currentUser.id !== user.id)
        return;
    const changed = currentUser.alarm_sound !== user.alarm_sound || currentUser.alarm_volume !== user.alarm_volume;
    currentUser = user;
    renderAccount(user);
    if (changed) {
        stopAlarmSound();
        updateSoundStatus();
        startAlarmSound();
    }
}
// Show feedback inside the account settings form.
function settingsMessage(id, text = "", error = false) { $(id).textContent = text; $(id).dataset.error = String(error); }
// Disable settings controls while a request is running.
function setSettingsBusy(busy) {
    settingsBusy = busy;
    for (const control of settingsDialog.querySelectorAll("button,input,select"))
        control.disabled = busy;
    $("saveSettings").disabled = busy || avatarReading;
}
// Stop the alarm sound preview.
function stopPreview() {
    previewGeneration++;
    clearTimeout(previewTimeout);
    stopSource(previewSource);
    previewSource = null;
    $("previewTone").textContent = "Preview sound";
}
// Show or hide a settings section and update its accessibility state.
function setSettingsExpanded(buttonId, panelId, expanded) {
    $(panelId).hidden = !expanded;
    $(buttonId).setAttribute("aria-expanded", String(expanded));
}
// Clear and hide the password change form.
function resetPasswordChange() {
    $("passwordForm").reset();
    setSettingsExpanded("showPasswordForm", "passwordForm", false);
    settingsMessage("passwordMessage");
}
// Clear and hide the account deletion form.
function resetDelete() {
    $("deleteAccountForm").reset();
    setSettingsExpanded("showDeleteAccount", "deleteAccountForm", false);
    settingsMessage("deleteMessage");
}
// Close settings and cancel any unfinished image preview.
function closeSettings(force = false) {
    if (settingsBusy && !force)
        return;
    stopPreview();
    avatarGeneration++;
    avatarReading = false;
    draftAvatar = null;
    $("saveSettings").disabled = settingsBusy;
    $("settingsForm").reset();
    resetPasswordChange();
    resetDelete();
    setSettingsExpanded("showAlarmPreferences", "alarmPreferences", false);
    $("settingsAvatar").replaceChildren();
    for (const id of ["settingsMessage", "logoutMessage"])
        settingsMessage(id);
    if (settingsDialog.open)
        settingsDialog.close();
}
// Open account settings with the current saved details.
$("accountSettingsBtn").addEventListener("click", () => {
    if (!currentUser || settingsBusy || activeAlarm || settingsDialog.open)
        return;
    $("settingsName").value = currentUser.name;
    $("settingsEmail").value = currentUser.email;
    draftAvatar = currentUser.avatar ?? null;
    $("alarmTone").value = currentUser.alarm_sound || "classic";
    $("alarmVolume").value = currentUser.alarm_volume ?? 70;
    $("volumeValue").textContent = `${$("alarmVolume").value}%`;
    renderAvatar($("settingsAvatar"), currentUser.name, draftAvatar);
    settingsDialog.showModal();
    settingsDialog.scrollTop = 0;
});
$("closeSettings").addEventListener("click", () => closeSettings());
settingsDialog.addEventListener("cancel", e => { e.preventDefault(); closeSettings(); });
$("settingsName").addEventListener("input", () => renderAvatar($("settingsAvatar"), $("settingsName").value, draftAvatar));
$("removeAvatar").addEventListener("click", () => {
    avatarGeneration++;
    avatarReading = false;
    draftAvatar = null;
    $("avatarFile").value = "";
    $("saveSettings").disabled = settingsBusy;
    renderAvatar($("settingsAvatar"), $("settingsName").value, null);
    settingsMessage("settingsMessage");
});
// Check the selected image, crop it to a square and resize it before saving.
$("avatarFile").addEventListener("change", async () => {
    const file = $("avatarFile").files[0];
    if (!file)
        return;
    const generation = ++avatarGeneration;
    avatarReading = true;
    $("saveSettings").disabled = true;
    let url;
    try {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)
            throw new Error("Choose a JPG, PNG or WebP image up to 5 MB.");
        url = URL.createObjectURL(file);
        const img = new Image();
        img.src = url;
        await img.decode();
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        if (!side || img.naturalWidth * img.naturalHeight > 40000000)
            throw new Error("Choose a smaller image.");
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, 256, 256);
        ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
        if (generation !== avatarGeneration || !settingsDialog.open)
            return;
        draftAvatar = canvas.toDataURL("image/jpeg", 0.85);
        renderAvatar($("settingsAvatar"), $("settingsName").value, draftAvatar);
        settingsMessage("settingsMessage", "Image ready. Save changes to update your profile.");
    }
    catch (e) {
        if (generation === avatarGeneration)
            settingsMessage("settingsMessage", e.message || "Could not open image.", true);
    }
    finally {
        if (url)
            URL.revokeObjectURL(url);
        if (generation === avatarGeneration) {
            avatarReading = false;
            $("saveSettings").disabled = settingsBusy;
            $("avatarFile").value = "";
        }
    }
});
// Open or close the alarm settings section.
$("showAlarmPreferences").addEventListener("click", () => {
    const expanded = $("alarmPreferences").hidden;
    if (!expanded)
        stopPreview();
    setSettingsExpanded("showAlarmPreferences", "alarmPreferences", expanded);
});
// Show password fields only when the user chooses to change the password.
$("showPasswordForm").addEventListener("click", () => {
    if (!$("passwordForm").hidden) {
        resetPasswordChange();
        return;
    }
    resetDelete();
    stopPreview();
    setSettingsExpanded("showPasswordForm", "passwordForm", true);
    $("currentPassword").focus();
});
$("cancelPasswordChange").addEventListener("click", () => {
    resetPasswordChange();
    $("showPasswordForm").focus();
});
$("alarmTone").addEventListener("change", stopPreview);
$("alarmVolume").addEventListener("input", () => { stopPreview(); $("volumeValue").textContent = `${$("alarmVolume").value}%`; });
// Play a short sample of the selected sound and volume.
$("previewTone").addEventListener("click", async () => {
    if (previewSource) {
        stopPreview();
        return;
    }
    const generation = ++previewGeneration;
    if (Number($("alarmVolume").value) === 0) {
        settingsMessage("settingsMessage", "Volume is muted. Increase it to preview the sound.");
        return;
    }
    await enableSound();
    if (generation !== previewGeneration || !settingsDialog.open || activeAlarm)
        return;
    if (!soundReady()) {
        settingsMessage("settingsMessage", "Audio unavailable. Check your browser sound settings.", true);
        return;
    }
    previewSource = makeSound($("alarmTone").value, Number($("alarmVolume").value), true);
    $("previewTone").textContent = "Stop preview";
    previewTimeout = setTimeout(stopPreview, 4000);
});
// Save the profile and alarm settings to the server.
$("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser || settingsBusy || avatarReading)
        return;
    const generation = authGeneration;
    stopPreview();
    setSettingsBusy(true);
    settingsMessage("settingsMessage");
    try {
        const { user } = await request("/api/auth/profile", "POST", { name: $("settingsName").value, avatar: draftAvatar, alarm_sound: $("alarmTone").value, alarm_volume: Number($("alarmVolume").value) });
        if (generation !== authGeneration)
            return;
        applyAccount(user);
        settingsMessage("settingsMessage", "Changes saved.");
    }
    catch (e) {
        if (!e.staleSession && generation === authGeneration && currentUser)
            settingsMessage("settingsMessage", e.message, true);
    }
    finally {
        if (generation === authGeneration)
            setSettingsBusy(false);
    }
});
// Check matching passwords and request a password change.
$("passwordForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser || settingsBusy)
        return;
    if ($("newPassword").value !== $("repeatPassword").value) {
        settingsMessage("passwordMessage", "New passwords do not match.", true);
        return;
    }
    const generation = authGeneration;
    setSettingsBusy(true);
    settingsMessage("passwordMessage");
    try {
        await request("/api/auth/password", "POST", { current_password: $("currentPassword").value, new_password: $("newPassword").value });
        if (generation !== authGeneration)
            return;
        $("passwordForm").reset();
        settingsMessage("passwordMessage", "Password changed. Other sessions signed out.");
    }
    catch (e) {
        if (!e.staleSession && generation === authGeneration && currentUser)
            settingsMessage("passwordMessage", e.message, true);
    }
    finally {
        if (generation === authGeneration)
            setSettingsBusy(false);
    }
});
// Show the account deletion confirmation form.
$("showDeleteAccount").addEventListener("click", () => {
    if (!$("deleteAccountForm").hidden) {
        resetDelete();
        return;
    }
    resetPasswordChange();
    stopPreview();
    setSettingsExpanded("showDeleteAccount", "deleteAccountForm", true);
    $("deletePassword").focus();
});
$("cancelDeleteAccount").addEventListener("click", () => {
    resetDelete();
    $("showDeleteAccount").focus();
});
// Request account deletion and clear local account data after success.
$("deleteAccountForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser || settingsBusy)
        return;
    const generation = authGeneration;
    const key = categoryKey();
    stopPreview();
    setSettingsBusy(true);
    settingsMessage("deleteMessage");
    try {
        await request("/api/auth/delete", "POST", { current_password: $("deletePassword").value, confirmation: $("deleteConfirmation").value });
        if (generation !== authGeneration)
            return;
        try {
            localStorage.removeItem(key);
        }
        catch { /* Optional local preferences. */ }
        showAuth("Your account has been deleted.");
    }
    catch (e) {
        if (!e.staleSession && generation === authGeneration && currentUser)
            settingsMessage("deleteMessage", e.message, true);
    }
    finally {
        if (generation === authGeneration)
            setSettingsBusy(false);
    }
});
for (const [id, mode] of [["loginTab", "login"], ["registerTab", "register"]])
    $(id).addEventListener("click", () => {
        if (!authBusy)
            setAuthMode(mode);
    });
$("authSwitch").addEventListener("click", () => {
    if (!authBusy)
        setAuthMode(authMode === "login" ? "register" : "login");
});
$("authForm").addEventListener("input", () => { $("authError").textContent = ""; });
// Send login or registration details and open the dashboard on success.
$("authForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (authBusy)
        return;
    const register = authMode === "register";
    const password = $("profilePassword").value;
    if (register && password !== $("confirmPassword").value) {
        $("authError").textContent = "Passwords do not match.";
        return;
    }
    authBusy = true;
    $("authSubmit").disabled = true;
    $("authError").textContent = "";
    try {
        const result = await request(`/api/auth/${authMode}`, "POST", { name: $("profileName").value, email: $("profileEmail").value, password });
        await openDashboard(result.user);
    }
    catch (e) {
        if (!e.staleSession)
            $("authError").textContent = e.message;
    }
    finally {
        authBusy = false;
        $("authSubmit").disabled = false;
    }
});
// End the server session and return to the login page.
$("logoutBtn").addEventListener("click", async () => {
    if (!currentUser || !settingsDialog.open || authBusy || settingsBusy || mutationBusy || alarmBusy)
        return;
    const generation = authGeneration;
    authBusy = true;
    stopPreview();
    setSettingsBusy(true);
    settingsMessage("logoutMessage");
    try {
        await request("/api/auth/logout", "POST");
        if (generation === authGeneration)
            showAuth();
    }
    catch (e) {
        if (!e.staleSession && generation === authGeneration)
            settingsMessage("logoutMessage", `Could not log out: ${e.message}`, true);
    }
    finally {
        authBusy = false;
        if (generation === authGeneration)
            setSettingsBusy(false);
    }
});
// Load the current user's reminders and refresh the view when they change.
async function loadReminders() {
    if (!currentUser || loading || mutationBusy || alarmBusy)
        return;
    const generation = authGeneration;
    loading = true;
    try {
        const rows = await request();
        if (generation !== authGeneration)
            return;
        if (JSON.stringify(rows) !== JSON.stringify(reminders)) {
            reminders = rows;
            refreshDashboard();
        }
    }
    catch (e) {
        if (generation === authGeneration && currentUser && !e.staleSession)
            status(`Could not load reminders. Check the server: ${e.message}`);
    }
    finally {
        if (generation === authGeneration) {
            loading = false;
            checkAlarms();
        }
    }
}
// Check for an existing login when the page first opens.
async function initialize() {
    try {
        const { user } = await request("/api/auth/session");
        if (user)
            await openDashboard(user);
        else
            showAuth();
    }
    catch (e) {
        if (!e.staleSession)
            showAuth(`Could not connect to the server: ${e.message}`);
    }
}
// Refresh the session and reminders so changes in another tab are shown here too.
async function refreshSession() {
    if (!currentUser || authBusy || mutationBusy || alarmBusy || loading || settingsBusy || sessionRefreshBusy)
        return;
    const generation = authGeneration;
    sessionRefreshBusy = true;
    try {
        const { user } = await request("/api/auth/session");
        if (generation !== authGeneration)
            return;
        if (!user || user.id !== currentUser.id) {
            showAuth("Your session changed. Please log in again.");
            return;
        }
        if (!settingsDialog.open)
            applyAccount(user);
        await loadReminders();
    }
    catch { /* Retry on the next focus, change notice or periodic refresh. */ }
    finally {
        if (generation === authGeneration)
            sessionRefreshBusy = false;
    }
}
// Listen for changes made in other tabs of the same website.
let changeChannel = null;
try {
    if (typeof BroadcastChannel !== "undefined") {
        changeChannel = new BroadcastChannel("reminder-app-changes");
        changeChannel.addEventListener("message", () => { void refreshSession(); });
    }
}
catch { /* Focus and periodic refresh remain available. */ }
// Tell other open tabs to refresh their data.
function notifyChanges() {
    try {
        changeChannel?.postMessage("refresh");
    }
    catch { /* Optional cross-tab synchronization. */ }
}
// Start the page, check alarms every second and refresh the session regularly.
refreshDashboard();
updateSoundStatus();
void initialize();
setInterval(checkAlarms, 1000);
setInterval(() => {
    if (!document.hidden || activeAlarm)
        void refreshSession();
}, 15000);
document.addEventListener("visibilitychange", () => {
    if (!document.hidden)
        void refreshSession();
});
window.addEventListener("focus", () => void refreshSession());
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && $("sidebar").classList.contains("open") &&
        !reminderModal.open && !$("categoryModal").open && !settingsDialog.open && !alarmDialog.open) {
        $("sidebar").classList.remove("open");
        $("menuToggle").setAttribute("aria-expanded", "false");
        $("menuToggle").focus();
    }
});
