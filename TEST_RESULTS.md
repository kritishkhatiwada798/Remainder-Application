# V10 account layout and settings verification

Source: `Reminder_App_V9_Profile_Header.zip`. V10 is a frontend-only update: the avatar/name/gear sit above New Reminder on the right, the email is absent from the dashboard, Log out is inside Account Settings only, and the password form is collapsed until requested. Alarm preferences and account deletion also use compact expandable controls. Password fields clear and remask on cancel/close; switching between password change and deletion clears the other sensitive form. Logout failures are displayed within settings. The login email remains read-only inside settings.

## V10 checks performed

- 35/35 Node JavaScript/API tests passed using Node 22.16.0 and disposable SQLite databases, including a new private-section reset test.
- 6/6 HTML/accessibility structure checks passed, including profile above the reminder button in DOM order, logout within the settings dialog only, no dashboard email element, default hidden sections, and valid disclosure controls.
- Full Chromium 144.0.7559.96 browser regression suite passed using the existing isolated source/API harness (`OFFLINE_BROWSER_TEST=1`) on a new disposable database and separate port 3010. The harness runs the actual HTML, CSS and JavaScript with an isolated SQLite API bridge rather than native Deno/browser navigation.
- Browser checks at 1280, 1024, 768, 390 and 320px verified the profile is above and right-aligned with New Reminder, the name/avatar control is visible, logout and email are absent from the dashboard, and there is no horizontal document overflow. Desktop and mobile header/settings screenshots were visually inspected.
- Tested default collapsed password, alarm and delete sections; open/change/cancel/reopen password flow; masking and clearing discarded passwords; login with the new password; profile image and name updates; sound and volume changes; logout from settings; account isolation; account deletion; alarm, snooze, countdown, calendar, completed view, sorting, filtering and CRUD regressions. No uncaught JavaScript errors were detected by the suite.
- JavaScript syntax, Python test compilation, bundled database integrity and final ZIP integrity checked. The production backend and bundled database are unchanged from V9.

Native Deno startup and physical speaker output were not tested. Browser checks exercised actual Web Audio signal/node behavior, not physical speakers. Keep the existing working database when upgrading.

## Historical V9 verification

# V9 profile-header update and verification

Source: `Reminder_App_V8_Reviewed.zip`. V9 moves the account controls to the top-right header. Account settings, logout, authentication, reminders, alarm logic and the database schema are unchanged. Only the HTML and CSS are changed in the running application; documentation and tests are updated to match.

## V9 checks performed

- 34/34 Node JavaScript/API tests passed using Node 22.16.0 and disposable SQLite databases.
- 5/5 static HTML/accessibility checks passed, including unique account button IDs and confirmation that profile and logout are now in the header, not the sidebar.
- The full Chromium browser regression suite passed using the existing isolated source/API harness (`OFFLINE_BROWSER_TEST=1`) with Chromium 144.0.7559.96. Direct localhost browser navigation was blocked, so the harness loaded the actual HTML, CSS and JavaScript into the browser and called the isolated local SQLite API through its existing test bridge. It did not use the user's database.
- Header position, visibility of the profile, logout and New Reminder controls, and no horizontal document overflow were checked at widths of 1280, 1024, 768, 390 and 320 pixels. The desktop and 390px mobile screenshots were visually inspected.
- Account settings opened directly on mobile with the sidebar closed. Existing registration, login/logout, editing profile and settings, account isolation, password visibility, alarm, countdown, calendar, CRUD and completion flows passed their browser regressions. No uncaught JavaScript errors were detected by that suite.

Native Deno startup and physical speaker output were not verified. The browser test checked actual Web Audio signal/node behavior, not physical speakers. V9 preserves V8's backend and bundled database unchanged.

## Historical V8 review report

The following section records the previous V8 review, including the limitations of that earlier environment. V9 browser checks above are new results.

# V8 review and verification report

Review date: 3 December 2026. Source: `Reminder_App_V7_Calendar.zip`.

## Result and scope

The V7 source was reviewed across authentication, ownership, SQLite persistence, reminder/alarm state, forms, account settings, calendar dates and test isolation. Confirmed defects were corrected in V8. The existing production runtime and dependencies were retained.

**Available automated checks: 34 Node tests and 4 Python structural/accessibility tests pass.** JavaScript syntax and Python compilation checks pass. These are current V8 results, not carried-forward claims from earlier versions.

**Full browser and native Deno execution remain unverified in this environment.** The installed `/usr/bin/chromium` wrapper points to a missing executable. A normal Playwright Chromium installation failed with HTTP 403. No alternative download route or browser restriction bypass was used. Deno was not installed. No claim is made of current browser layout, native dialog keyboard behavior, real Web Audio playback, physical speaker output, device-sleep delivery or error-free behavior on every device.

## Reproduced defects and fixes

| Finding | Impact before the fix | V8 correction / evidence |
| --- | --- | --- |
| Authentication checked before an awaited reminder request body | A paused create/edit/alarm request could finish after logout, password revocation or account deletion | Reauthenticate before mutation; delayed-stream tests return 401 without data changes |
| Alarm conflict check ignored title/notes changes | An old popup could dismiss newly edited content with unchanged date/time | Additive revision migration; versioned edit/delete/alarm operations reject stale snapshots with 409 |
| Late client response belonged to an older login | Old data or a delayed 401 could affect the new account UI | Generation and account guards on request results, settings writes and loading cleanup |
| Refresh skipped active alarms | An alarm remained active after another tab completed or snoozed it | Fetch while an alarm is open; stop/close completed and snoozed records; update displayed fields with the action revision |
| Cancel during profile image decoding left Save disabled | Reopening account settings could prevent saving | Restore Save state when closing and invalidate outstanding image work |
| Unbounded JSON and reminder text | Unexpected or excessive input could be buffered or stored without defined limits | Bounded streaming reader, media type/object/UTF-8 checks, input/date limits |
| Generic editor overlays and off-screen sidebar focus | Missing modal behavior, errors behind overlays and hidden navigation in the tab order | Native editor dialogs, local error messages, labels and mobile visibility rules |
| Early-year calendar arithmetic and spring clock gap | Years below 100 could become years in the 1900s; a missing local time could shift silently | Calendar date cloning/four-digit keys and bounds; validate actual local date/time components |
| Tests could connect to the user's real app | The first automated account could claim legacy unowned reminders | In-memory isolated Deno server; Node adapter refuses existing paths; browser preflight requires test-server header |

## Executed checks

| Check group | Count | What was exercised |
| --- | ---: | --- |
| Existing API regression tests | 3 | Legacy migrations, snooze/dismiss persistence and re-arm, input validation, authentication, user isolation, hashed passwords/tokens, profile settings, password rotation and account deletion |
| Review API regressions | 6 | Delayed writes after session revocation/deletion, revision conflicts and ownership, persistence of revision migration, malformed/oversized JSON, UTF-8 and field/date boundaries, non-blocking oversize rejection |
| Frontend state regressions | 18 | Canceled image reads, late success/error responses across accounts, stale 401, settings operations, active alarm completion/snooze/detail refresh, loading cleanup, change notifications |
| Calendar/date logic | 5 | February 2028/2000/2100, years 0099/0096, year transitions and bounds, selected-day counts and ordering, snoozes crossing days/months, completed exclusion, empty dates, Copenhagen spring DST gap |
| Isolated HTTP adapter safety | 2 | Refusal of existing database/empty file/symlink without byte changes; fresh server static/auth/404 responses and isolation header |
| HTML/selected text contrast | 4 | Balanced markup, unique IDs, labels and ARIA references, every literal JavaScript ID reference, modal errors/input bounds, selected text colors at least 4.5:1 on normal backgrounds |

The frontend tests execute the exact shipped functions in Node VM contexts with controlled state/DOM doubles. They verify logic and state transitions, not browser rendering or audio engine behavior. Contrast checks cover the explicitly edited colors, not a complete accessibility conformance audit.

Environment: Node 24.22.3 on Linux; Python 3.12. Browser/runtime limitations are described above. All database mutation tests used disposable databases. The original bundled database was checked read-only and compared to the V7 ZIP.

## Commands used

```sh
node --test tests/*-test.mjs
python3 tests/ui-structure-test.py
```

Every application/test `.js` and `.mjs` file was also checked with `node --check`. Python test scripts were compiled without execution errors. The final ZIP was tested for archive integrity and inspected to exclude caches, logs and disposable databases.

## Changes requiring attention when upgrading

- Preserve and back up your own `reminders.db`; the ZIP contains the original empty database, not your working data.
- Replace backend and frontend together. The new UI always submits the reminder revision. For compatibility, older API clients may omit revisions; those clients do not gain revision-based conflict protection.
- The migration adds `revision INTEGER NOT NULL DEFAULT 1` without deleting rows.
- New/edited titles, notes and categories have limits of 200, 10,000 and 80 characters. Existing stored content is preserved.
- Test adapters now require a fresh, nonexistent database filename. The Deno test no longer uses a separately running application server.

## Remaining verification and useful next improvements

A real-browser rerun of `tests/browser-test.py`, native Deno startup/test execution, and a device audio check remain outstanding. Historical V7 browser verification does not establish that the revised V8 interface has passed those checks.

Recommended product priorities are server-scheduled background notification delivery, password recovery with verified email, account-scoped backups/export, and then recurring reminders/configurable snooze. Calendar and alarm times still use the browser's local timezone. Multiple tabs may initially sound the same alarm even though their saved state now synchronizes. See the README for behavior and the relevant MDN/OWASP references.
