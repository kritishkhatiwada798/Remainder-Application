# Remainder Application

Remainder App is a web-based reminder management application that helps users organise everyday tasks, schedule alarms and keep track of completed reminders. The application provides a personalised dashboard, an interactive calendar and persistent storage using SQLite.

## Features

- **Reminder management:** Create, view, edit and delete reminders with a title, description, date, time, priority and category.
- **Dashboard:** View total, due-today, upcoming and completed reminder counts. Search, filter, sort and group reminders by priority or category.
- **Alarm notifications:** Receive a popup and repeating sound when a reminder becomes due. Snooze for five minutes or dismiss to mark it completed. Multiple due reminders are handled sequentially.
- **Live countdown:** See the time remaining until the nearest reminder due today. If none are due today, the dashboard displays the nearest upcoming reminder instead. Completed reminders are excluded.
- **Calendar:** Navigate months, view highlighted dates and pending reminder counts, select a date to see its reminders, and create, edit or delete reminders from the calendar.
- **User accounts:** Register, log in and log out. Each account has its own reminders and preferences. Password fields include show/hide controls.
- **Account settings:** Change the display name, upload or remove a profile image, change the password, select alarm sounds, adjust volume and delete the account. The profile button is at the top right of the dashboard, above New Reminder.
- **Completed reminders:** Completed reminders appear in their own section and can be edited to reactivate them.
- **Responsive interface:** Supports desktop, tablet and mobile layouts.

## Technologies used

| Technology | Purpose |
| --- | --- |
| HTML | Application structure and forms |
| CSS | Styling and responsive layout |
| JavaScript | Frontend logic, alarms, calendar and API communication |
| Deno | HTTP server and backend runtime |
| SQLite (`node:sqlite`) | Persistent account, session and reminder storage |
| Web Audio API | Alarm sound generation and playback |
| Node.js | Automated JavaScript testing |

## Installation and setup

### Requirements

- Deno with support for `node:sqlite` (use a recent compatible release).
- A modern web browser.
- Node.js 22.13 or newer if running the JavaScript test suite.

### Run the application

1. Download or clone the application source code and extract it if necessary.
2. Open the extracted folder containing `deno.json` and `server.js` in VS Code or a terminal.
3. Run:

   ```bash
   deno task start
   ```

4. Open [http://localhost:3000](http://localhost:3000) in your browser.
5. Create a profile or log in to an existing account.

The server listens locally on port 3000. No separate database server or npm installation is required. Deno may download the JSR file-server dependency on the first run.

## How to use the application

### Create and manage reminders

1. Select **New Reminder**.
2. Enter the reminder details, including the scheduled date and time.
3. Choose a priority and category and save the reminder.
4. Use the dashboard controls to search, filter, sort or group reminders. Search applies to the selected section: completed reminders can be searched in the Completed section.
5. Use the edit or delete controls to manage existing reminders.

### Alarms and countdowns

When the scheduled time is reached, the application opens an alarm popup and plays the selected sound if browser audio is permitted. Interact with the website first to enable browser audio. Keep the website open and the computer awake.

- **Snooze 5 min:** Stops the alarm and schedules it again five minutes later.
- **Dismiss:** Stops the alarm and moves the reminder to the Completed section.

The dashboard updates automatically and displays the next pending reminder.

### Calendar

Select **Calendar** in the sidebar. Dates containing pending reminders are highlighted with their reminder counts. Click a date to see its reminders in chronological order or an empty-state message. Use the previous/next buttons to browse months and **Today** to return to the current date. Snoozed reminders appear on their effective due date; completed reminders are excluded.

### Account settings

Click the profile name, image or settings icon at the top right. Edit the display name or upload a JPG, PNG or WebP profile image (up to 5 MB). Expand **Alarm preferences** to select Classic, Gentle, Digital or Chime and adjust the volume. A volume of 0% produces a silent alarm popup. Save changes to apply preferences.

Select **Change password** to open the password form. Registration and password changes require passwords of 8–128 characters. **Log out** is available inside Account Settings. Account deletion requires the current password and typing `DELETE`; it permanently removes the account, its reminders and sessions.

## Project structure

The JavaScript-only test suite is included. Source files use consistent indentation and short comments explaining the main functions.

```text
Remainder app/
|-- public/
|   |-- index.html
|   |-- style.css
|   |-- script.js
|   `-- favicon.ico
|-- tests/
|   |-- portfolio-validation-test.js
|   |-- remainder-test.js
|   |-- alarm-api-test.js
|   |-- auth-api-test.js
|   |-- settings-api-test.js
|   |-- calendar-logic-test.js
|   |-- frontend-state-test.js
|   |-- review-api-test.js
|   |-- test-server-safety-test.js
|   |-- node-test-server.js
|   `-- run-tests.js
|-- auth.js
|-- reminder-api.js
|-- server.js
|-- .gitignore
|-- reminders.db (created locally when the server starts)
|-- deno.json
|-- deno.lock
|-- README.md
`-- TEST_RESULTS.md
``` 

`server.js` serves the frontend and routes API requests. `reminder-api.js` handles reminder operations and database integration. `auth.js` handles authentication, sessions and account settings. The frontend communicates with these modules through HTTP API requests.

## Database and security

SQLite stores reminders, users and login sessions. Reminder records are associated with their account owner and include scheduling details, priority, category, completion status, snooze time and a revision number. Passwords are hashed using scrypt with random salts. The backend checks authentication and reminder ownership, validates incoming data and uses parameterised SQL queries. Revision checks help prevent outdated edits and alarm actions from overwriting newer changes in another tab.

Custom categories not yet attached to a reminder are stored as account-scoped browser preferences. Categories attached to saved reminders are stored in SQLite.

**Back up `reminders.db` before upgrading.** Stop the server before copying the database. Keep your existing database rather than replacing it. The source package does not contain a database, and Git ignores local SQLite data. Schema updates are applied automatically on startup. When upgrading an older database without accounts, the first registered account inherits previously unowned reminders.

## Testing

The included `tests` folder contains JavaScript only. The Deno test and Node.js test suites use separate test databases.

Run the complete Node.js suite from the application root:

```bash
node tests/run-tests.js
```

Run an individual test suite:

```bash
node --test tests/alarm-api-test.js
```

Run the separate Deno HTTP test:

```bash
deno test --allow-net=127.0.0.1 --allow-read tests/remainder-test.js
```

No running application server or additional npm packages are required. The tests use isolated databases, protecting existing account and reminder data.

| Test suite | Coverage |
| --- | --- |
| Reminder and alarm API | Create, retrieve, update, delete, snooze and dismiss |
| Authentication API | Registration, login, sessions and account isolation |
| Account settings API | Profile updates, preferences, password changes and deletion |
| Calendar logic | Date calculations, reminder counts and scheduling boundaries |
| Frontend state | Account transitions, alarm refresh and conflicting operations |
| Review API | Validation, migrations and revision conflicts |
| Test-server safety | Protection of existing database files |

After formatting and commenting, all 35 Node.js tests passed again. An additional Chromium regression check of the actual frontend also passed using an isolated API adapter. The browser check was performed separately and its Python harness is not distributed with this JavaScript-only project. Native Deno startup and physical speaker output were not verified in the review environment. See `TEST_RESULTS.md` for the results and limitations.

## Known limitations and future improvements

- Alarms depend on the running webpage and browser audio permission. They are not reliable when the browser is closed, suspended or the computer is asleep.
- Multiple open tabs may initially ring the same reminder.
- Forgotten-password recovery and email verification are not implemented.
- Recurring reminders, configurable snooze duration and account-level export/import are possible future improvements.
- The application is intended for local use. Public deployment would require further security and deployment review.

## Version

Formatted and Commented Source. Includes the existing reminder, alarm, countdown, calendar and account functionality, with a simplified account menu and profile controls in the top-right dashboard header.

## Portfolio 2 verification (4 December 2026)

Kritish Khatiwada ran the 70 portfolio tests in Windows PowerShell, Pratik and Aayush were also present during the testing. All 70 passed, with 0 failures and 0 skipped. The captured output is in [evidence/portfolio-test-results.txt](evidence/portfolio-test-results.txt). It includes the command, each field result and the final totals. Console symbols have been restored for readability.

From this extracted folder, run `node tests/run-tests.js` to run the project and portfolio tests together. On Node.js 24.22.3, this run passed 105 tests.

Run `node --test tests/portfolio-validation-test.js` to run the 69 reminder-field cases and the on-disk database test on their own. The field tests print the expected and observed data for the portfolio log. Each run uses test accounts and temporary or in-memory databases. These verification tests were added with assistance from ChatGPT (Codex) after implementation.

The normal application entry point is `deno task start`. The existing TEST_RESULTS.md records the earlier V10 verification. The results above are from the Node.js run for Portfolio 2.
