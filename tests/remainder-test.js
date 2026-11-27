
const BASE_URL = "http://localhost:3000";
const API_URL = `${BASE_URL}/api/reminders`;

async function check(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

Deno.test("Reminder App - Automated Test Run", async () => {
    const createdIds = [];

    try {
        // TC01 - Open the application
        console.log("\nTC01 - Open application");

        const homeResponse = await fetch(BASE_URL);

        await check(
            homeResponse.ok,
            "Application did not load"
        );

        console.log("PASS: Application is running");


        // TC02 - Add a new reminder
        console.log("\nTC02 - Add a reminder");

        const newReminder = {
            title: "Test University Assignment",
            notes: "Automated testing",
            date: "2026-12-01",
            time: "14:00",
            priority: "High",
            category: "Study"
        };

        const addResponse = await fetch(API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(newReminder)
        });

        await check(
            addResponse.status === 201,
            "Could not create reminder"
        );

        const savedReminder = await addResponse.json();
        const reminderId = savedReminder.id;

        createdIds.push(reminderId);

        await check(reminderId, "Reminder ID was not returned");

        console.log("PASS: Reminder created");


        // TC03 - Add reminder without title
        console.log("\nTC03 - Add reminder without title");

        const invalidResponse = await fetch(API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                notes: "Invalid reminder",
                date: "2026-12-01",
                time: "14:00"
            })
        });

        await check(
            invalidResponse.status === 400,
            "Application accepted a reminder without a title"
        );

        console.log("PASS: Invalid reminder rejected");


        // TC04 - Retrieve saved reminders
        console.log("\nTC04 - Retrieve saved reminders");

        const getResponse = await fetch(API_URL);
        const reminders = await getResponse.json();

        await check(
            reminders.some(r => r.id === reminderId),
            "Saved reminder was not found"
        );

        console.log("PASS: Saved reminder retrieved");


        // TC05 - Find reminder for editing
        console.log("\nTC05 - Find reminder for editing");

        const reminderToEdit = reminders.find(
            r => r.id === reminderId
        );

        await check(
            reminderToEdit !== undefined,
            "Reminder could not be found for editing"
        );

        console.log("PASS: Existing reminder found");


        // TC06 and TC07 - Edit title, date and time
        console.log("\nTC06/TC07 - Edit reminder");

        const updateResponse = await fetch(
            `${API_URL}/${reminderId}`,
            {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: "Updated University Assignment",
                    notes: "Updated test information",
                    date: "2026-12-05",
                    time: "16:00",
                    priority: "Medium",
                    category: "Study",
                    completed: false
                })
            }
        );

        await check(
            updateResponse.ok,
            "Reminder could not be updated"
        );

        const updatedReminder = await updateResponse.json();

        await check(
            updatedReminder.title === "Updated University Assignment",
            "Title was not updated"
        );

        await check(
            updatedReminder.date === "2026-12-05" &&
            updatedReminder.time === "16:00",
            "Date or time was not updated"
        );

        console.log("PASS: Reminder updated");


        // TC08/TC09 - Delete reminder
        console.log("\nTC08/TC09 - Delete reminder");

        const deleteResponse = await fetch(
            `${API_URL}/${reminderId}`,
            { method: "DELETE" }
        );

        await check(
            deleteResponse.ok,
            "Reminder could not be deleted"
        );

        createdIds.splice(createdIds.indexOf(reminderId), 1);

        console.log("PASS: Reminder deleted");


        // TC11 - Refresh and check deleted reminder
        console.log("\nTC11 - Check deleted reminder");

        const refreshResponse = await fetch(API_URL);
        const remainingReminders = await refreshResponse.json();

        await check(
            !remainingReminders.some(r => r.id === reminderId),
            "Deleted reminder appeared again"
        );

        console.log("PASS: Deleted reminder does not reappear");


        // TC12 - Add multiple reminders
        console.log("\nTC12 - Add multiple reminders");

        for (let i = 1; i <= 3; i++) {
            const response = await fetch(API_URL, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: `Multiple Test Reminder ${i}`,
                    notes: "Testing multiple reminders",
                    date: "2026-12-10",
                    time: "12:00",
                    priority: "Low",
                    category: "Personal"
                })
            });

            await check(
                response.status === 201,
                `Could not create reminder ${i}`
            );

            const reminder = await response.json();
            createdIds.push(reminder.id);
        }

        const multipleResponse = await fetch(API_URL);
        const allReminders = await multipleResponse.json();

        const foundCount = allReminders.filter(r =>
            createdIds.includes(r.id)
        ).length;

        await check(
            foundCount === 3,
            "Not all multiple reminders were saved"
        );

        console.log("PASS: Multiple reminders created");

        console.log("\nALL AUTOMATED TESTS PASSED!");

    } finally {
        // Clean up reminders created by this test
        for (const id of createdIds) {
            await fetch(`${API_URL}/${id}`, {
                method: "DELETE"
            });
        }
    }
});
