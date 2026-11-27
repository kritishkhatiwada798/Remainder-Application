// Get the HTML elements
const reminderForm = document.getElementById("reminderForm");
const reminderList = document.getElementById("reminderList");
const reminderModal = document.getElementById("reminderModal");
const newReminderBtn = document.getElementById("newReminderBtn");
const closeReminderModal = document.getElementById("closeReminderModal");

const API_URL = "/api/reminders";
let reminders = [];

reminderList.addEventListener("click", function (event) {
    const button = event.target.closest("button[data-action]");

    if (!button) return;

    const id = Number(button.dataset.id);

    if (button.dataset.action === "edit") {
        editReminder(id);
    }

    if (button.dataset.action === "delete") {
        deleteReminder(id);
    }
});

// Open the reminder form
newReminderBtn.addEventListener("click", function () {
    reminderForm.reset();

    document.getElementById("reminderId").value = "";
    document.getElementById("modalTitle").textContent = "New Reminder";

    reminderModal.classList.add("show");
});

// Close the reminder form
closeReminderModal.addEventListener("click", function () {
    reminderModal.classList.remove("show");
});

// Save a new reminder to the database

reminderForm.addEventListener("submit", async function (event) {
    event.preventDefault();

    const id = document.getElementById("reminderId").value;

    const reminder = {
        title: document.getElementById("reminderTitle").value,
        notes: document.getElementById("reminderNotes").value,
        date: document.getElementById("reminderDate").value,
        time: document.getElementById("reminderTime").value,
        priority: document.getElementById("reminderPriority").value,
        category: document.getElementById("reminderCategory").value
    };

    try {
        const response = await fetch(
            id ? `${API_URL}/${id}` : API_URL,
            {
                method: id ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(reminder)
            }
        );

        if (!response.ok) {
            throw new Error("Save failed");
        }

        reminderForm.reset();
        document.getElementById("reminderId").value = "";
        reminderModal.classList.remove("show");

        alert(id ? "Reminder updated successfully!" : "Reminder added successfully!");

        loadReminders();

    } catch (error) {
        alert("Could not save the reminder. Please check the server.");
    }
});

function displayReminder(reminder) {
    const card = document.createElement("div");
    card.classList.add("reminder-card");

    card.innerHTML = `
        <div class="reminder-info">
            <h3>${escapeHTML(reminder.title)}</h3>
            <p>${escapeHTML(reminder.notes || "")}</p>

            <div class="reminder-meta">
                <span>📅 ${escapeHTML(reminder.date || "")}</span>
                <span>⏰ ${escapeHTML(reminder.time || "")}</span>
                <span>${escapeHTML(reminder.priority || "Medium")} Priority</span>
                <span>${escapeHTML(reminder.category || "Personal")}</span>
            </div>
        </div>

        <div style="display:flex; gap:10px; margin-top:15px;">
            <button type="button"
                data-action="edit"
                data-id="${reminder.id}"
                style="padding:8px 15px; cursor:pointer; background:#6c63ff; color:white; border:0; border-radius:6px;">
                Edit
            </button>

            <button type="button"
                data-action="delete"
                data-id="${reminder.id}"
                style="padding:8px 15px; cursor:pointer; background:#e74c3c; color:white; border:0; border-radius:6px;">
                Delete
            </button>
        </div>
    `;

    reminderList.appendChild(card);
}

// Edit an existing reminder
function editReminder(id) {
    const reminder = reminders.find(r => r.id === id);

    if (!reminder) return;

    document.getElementById("reminderId").value = reminder.id;
    document.getElementById("reminderTitle").value = reminder.title;
    document.getElementById("reminderNotes").value = reminder.notes || "";
    document.getElementById("reminderDate").value = reminder.date;
    document.getElementById("reminderTime").value = reminder.time;
    document.getElementById("reminderPriority").value = reminder.priority;
    document.getElementById("reminderCategory").value = reminder.category;

    document.getElementById("modalTitle").textContent = "Edit Reminder";

    reminderModal.classList.add("show");
}



// Delete an existing reminder
async function deleteReminder(id) {
    if (!confirm("Are you sure you want to delete this reminder?")) {
        return;
    }

    try {
        const response = await fetch(`${API_URL}/${id}`, {
            method: "DELETE"
        });

        if (!response.ok) {
            throw new Error("Delete failed");
        }

        alert("Reminder deleted successfully!");

        loadReminders();

    } catch (error) {
        alert("Could not delete the reminder.");
    }
}



// Prevent HTML from being entered as reminder text
function escapeHTML(value) {
    const element = document.createElement("span");
    element.textContent = value;
    return element.innerHTML;
}

// One-time move of old localStorage reminders into the database
async function migrateLocalReminders() {
    const old = JSON.parse(localStorage.getItem("reminders")) || [];
    if (old.length === 0) return;

    for (const r of old) {
        await fetch(API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(r)
        });
    }
    localStorage.removeItem("reminders");
}

// Retrieve reminders from the database when the page loads
async function loadReminders() {
    try {
        await migrateLocalReminders();

        const response = await fetch(API_URL);

        if (!response.ok) {
            throw new Error("Could not load reminders");
        }

        reminders = await response.json();

        reminderList.innerHTML = "";
        reminders.forEach(displayReminder);

    } catch (error) {
        reminderList.innerHTML =
            "<p>Could not load reminders. Is the server running?</p>";
    }
}


/* ==============================
   REMINDER NOTIFICATION FUNCTION
============================== */

// Store reminders that have already been notified
const notifiedReminders = new Set(
    JSON.parse(localStorage.getItem("notifiedReminders") || "[]")
);

// Request permission to display notifications
document.addEventListener("click", function () {
    if ("Notification" in window &&
        Notification.permission === "default") {
        Notification.requestPermission();
    }
}, { once: true });

// Check if any reminder has reached its scheduled time
function checkReminders() {
    const now = new Date();

    reminders.forEach(function (reminder) {

        // Ignore completed reminders
        if (reminder.completed) {
            return;
        }

        const scheduledTime = new Date(
            `${reminder.date}T${reminder.time}`
        );

        const notificationId =
            `${reminder.id}-${reminder.date}-${reminder.time}`;

        // Check if the reminder is due
        if (
            now >= scheduledTime &&
            now - scheduledTime < 60000 &&
            !notifiedReminders.has(notificationId)
        ) {
            notifiedReminders.add(notificationId);

            localStorage.setItem(
                "notifiedReminders",
                JSON.stringify([...notifiedReminders])
            );

            showNotification(reminder);
        }
    });
}

// Display the reminder notification
function showNotification(reminder) {
    if (
        "Notification" in window &&
        Notification.permission === "granted"
    ) {
        new Notification("Reminder: " + reminder.title, {
            body: reminder.notes || "Your scheduled reminder is due."
        });
    } else {
        alert(
            "Reminder: " + reminder.title +
            "\n" + (reminder.notes || "Your reminder is due.")
        );
    }
}

// Check reminders every second
setInterval(checkReminders, 1000);



loadReminders();
