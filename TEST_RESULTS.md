# Remainder App source formatting and verification

## Scope

Reformatted and commented the 14 JavaScript files, HTML and CSS from V10 and the JavaScript-only testing package. No application logic was intentionally changed. The existing favicon and its HTML reference, README and .gitignore are included. The local database is deliberately excluded. Search remains section-specific.

## Checks performed

- 35 Node.js tests passed; zero failures.
- JavaScript syntax checked in all 14 JavaScript files.
- The original and revised JavaScript files were compared after normalising formatting and removing comments; all matched.
- Parsed CSS selectors, declaration values and order matched the original.
- HTML element nesting, attributes and meaningful text matched the original after allowing for the favicon link and comments.
- The existing Chromium regression suite passed using an isolated SQLite API adapter and an in-memory page loading bridge. Direct localhost navigation was blocked by the test environment. An initial run near midnight failed a test assumption that an alarm two minutes ahead was still due today. The full suite was rerun in UTC, with its midnight test adjusted accordingly; the Copenhagen daylight-saving case was covered by the JavaScript date tests.
- Native Deno execution and physical speaker output were not tested. Browser audio-node generation and playback behaviour were exercised.
- The separate browser harness was used only during verification; no Python or .mjs files are included in the delivered source.

## Run the included tests

```sh
node tests/run-tests.js
```

The Deno test can be run separately:

```sh
deno test --allow-net=127.0.0.1 --allow-read tests/remainder-test.js
```

## Recorded Chromium checks

```text
PASS: registration, validation, login, logout, profile and auth gate
PASS: no dashboard sound control; normal click silently enables real Web Audio
PASS: separate profiles and reminder persistence after switching accounts
PASS: calendar counts, selected date, empty state, month navigation, account isolation, keyboard, create/edit/delete and mobile layout
PASS: priority grouping, ascending/descending priority, date sort, filters, search, stats, category navigation
PASS: scheduled alarm, real looping sound, details, filter independence, simultaneous queue
PASS: calendar reflects snooze and excludes completed reminders after reload
PASS: dismissed reminders immediately leave dashboard and category views, remain completed after reload, search respects section
PASS: snooze for five minutes, next queued alarm, reload persistence, re-ring, dismissal and completed view
PASS: re-arming moves reminder back to active dashboard
PASS: alarm-only audio fallback works without prior interaction
PASS: edit/delete, mobile menu and viewport, no uncaught JavaScript errors
PASS: live countdown, zero at due time, snooze, completed exclusion, midnight transition, edit/delete, mobile layout and no uncaught errors
PASS: password visibility, independent toggles, keyboard activation, form/mode reset and submitting visible passwords
PASS: profile name/image, saved sound and volume, real selected alarm signal, silent alarm, password change, delete confirmation, mobile settings and no uncaught errors
```

## Recorded JavaScript test output

```text
TAP version 13
# (node:2879) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: legacy database upgrade, alarm persistence, validation and re-arming
ok 1 - legacy database upgrade, alarm persistence, validation and re-arming
  ---
  duration_ms: 373.156204
  type: 'test'
  ...
# (node:2880) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: account security, isolation, password hashing, persistence, logout and expiry
ok 2 - account security, isolation, password hashing, persistence, logout and expiry
  ---
  duration_ms: 627.498122
  type: 'test'
  ...
# Subtest: calendar renders Gregorian leap years, non-leap centuries and four-digit years below 100
ok 3 - calendar renders Gregorian leap years, non-leap centuries and four-digit years below 100
  ---
  duration_ms: 100.03178
  type: 'test'
  ...
# Subtest: calendar navigation crosses years and stops at supported date bounds
ok 4 - calendar navigation crosses years and stops at supported date bounds
  ---
  duration_ms: 87.533857
  type: 'test'
  ...
# Subtest: selected day counts pending reminders on effective snooze dates and sorts its agenda
ok 5 - selected day counts pending reminders on effective snooze dates and sorts its agenda
  ---
  duration_ms: 19.644043
  type: 'test'
  ...
# Subtest: a day without pending reminders has no badge and a useful empty state
ok 6 - a day without pending reminders has no badge and a useful empty state
  ---
  duration_ms: 3.959412
  type: 'test'
  ...
# Subtest: local-time validation rejects Copenhagen's spring DST gap and malformed dates
ok 7 - local-time validation rejects Copenhagen's spring DST gap and malformed dates
  ---
  duration_ms: 1.623077
  type: 'test'
  ...
# Subtest: canceling a pending avatar read restores Save changes for the next settings visit
ok 8 - canceling a pending avatar read restores Save changes for the next settings visit
  ---
  duration_ms: 3.478917
  type: 'test'
  ...
# Subtest: a forced settings close keeps Save disabled while a server write is pending
ok 9 - a forced settings close keeps Save disabled while a server write is pending
  ---
  duration_ms: 1.089362
  type: 'test'
  ...
# Subtest: closing account settings resets all private sections and password fields
ok 10 - closing account settings resets all private sections and password fields
  ---
  duration_ms: 1.935354
  type: 'test'
  ...
# Subtest: a late 200 reminder response cannot affect a newly signed-in account
ok 11 - a late 200 reminder response cannot affect a newly signed-in account
  ---
  duration_ms: 42.14408
  type: 'test'
  ...
# Subtest: a late 401 reminder response cannot affect a newly signed-in account
ok 12 - a late 401 reminder response cannot affect a newly signed-in account
  ---
  duration_ms: 1.737603
  type: 'test'
  ...
# Subtest: an expired current session still prompts for login
ok 13 - an expired current session still prompts for login
  ---
  duration_ms: 4.63639
  type: 'test'
  ...
# Subtest: late settingsForm success leaves the new account's settings untouched
ok 14 - late settingsForm success leaves the new account's settings untouched
  ---
  duration_ms: 3.543861
  type: 'test'
  ...
# Subtest: late settingsForm error leaves the new account's settings untouched
ok 15 - late settingsForm error leaves the new account's settings untouched
  ---
  duration_ms: 1.917999
  type: 'test'
  ...
# Subtest: late passwordForm success leaves the new account's settings untouched
ok 16 - late passwordForm success leaves the new account's settings untouched
  ---
  duration_ms: 1.785707
  type: 'test'
  ...
# Subtest: late passwordForm error leaves the new account's settings untouched
ok 17 - late passwordForm error leaves the new account's settings untouched
  ---
  duration_ms: 1.413809
  type: 'test'
  ...
# Subtest: late deleteAccountForm success leaves the new account's settings untouched
ok 18 - late deleteAccountForm success leaves the new account's settings untouched
  ---
  duration_ms: 1.781482
  type: 'test'
  ...
# Subtest: late deleteAccountForm error leaves the new account's settings untouched
ok 19 - late deleteAccountForm error leaves the new account's settings untouched
  ---
  duration_ms: 1.045001
  type: 'test'
  ...
# Subtest: refreshing an active alarm completed elsewhere closes the dialog and stops sound
ok 20 - refreshing an active alarm completed elsewhere closes the dialog and stops sound
  ---
  duration_ms: 8.156831
  type: 'test'
  ...
# Subtest: refreshing an active alarm snoozed elsewhere closes the dialog and stops sound
ok 21 - refreshing an active alarm snoozed elsewhere closes the dialog and stops sound
  ---
  duration_ms: 2.835666
  type: 'test'
  ...
# Subtest: refreshing edited active alarm details shows the same revision that its action will use
ok 22 - refreshing edited active alarm details shows the same revision that its action will use
  ---
  duration_ms: 1.915122
  type: 'test'
  ...
# Subtest: a previous account's late reminder load cannot unlock a newer account's loading state
ok 23 - a previous account's late reminder load cannot unlock a newer account's loading state
  ---
  duration_ms: 1.764224
  type: 'test'
  ...
# Subtest: a successful write notifies other tabs only after the current response body is accepted
ok 24 - a successful write notifies other tabs only after the current response body is accepted
  ---
  duration_ms: 1.906018
  type: 'test'
  ...
# Subtest: a read response does not broadcast a write notice
ok 25 - a read response does not broadcast a write notice
  ---
  duration_ms: 1.143784
  type: 'test'
  ...
# Subtest: an account change while parsing a write response suppresses the old tab notification
ok 26 - an account change while parsing a write response suppresses the old tab notification
  ---
  duration_ms: 1.707457
  type: 'test'
  ...
# (node:2923) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: revoked sessions cannot finish create, edit or alarm requests after logout
ok 27 - revoked sessions cannot finish create, edit or alarm requests after logout
  ---
  duration_ms: 617.372808
  type: 'test'
  ...
# Subtest: account deletion and password revocation cancel pending reminder writes
ok 28 - account deletion and password revocation cancel pending reminder writes
  ---
  duration_ms: 868.270488
  type: 'test'
  ...
# Subtest: revisions reject stale alarm actions, edits and deletes without changing another user data
ok 29 - revisions reject stale alarm actions, edits and deletes without changing another user data
  ---
  duration_ms: 295.990131
  type: 'test'
  ...
# Subtest: revision migration preserves legacy reminder content and survives reopening
ok 30 - revision migration preserves legacy reminder content and survives reopening
  ---
  duration_ms: 182.517198
  type: 'test'
  ...
# Subtest: JSON body and field limits reject malformed input while accepting valid boundaries
ok 31 - JSON body and field limits reject malformed input while accepting valid boundaries
  ---
  duration_ms: 130.508049
  type: 'test'
  ...
# Subtest: oversized streams are rejected without waiting for sender cancellation
ok 32 - oversized streams are rejected without waiting for sender cancellation
  ---
  duration_ms: 2.22077
  type: 'test'
  ...
# (node:2934) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: V4 migration, private preferences, password rotation and account deletion
ok 33 - V4 migration, private preferences, password rotation and account deletion
  ---
  duration_ms: 1972.67712
  type: 'test'
  ...
# (node:2945) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: browser test adapter refuses existing databases, empty files and symlinks without changing bytes
ok 34 - browser test adapter refuses existing databases, empty files and symlinks without changing bytes
  ---
  duration_ms: 303.646967
  type: 'test'
  ...
# Subtest: new disposable test servers identify themselves before any registration
ok 35 - new disposable test servers identify themselves before any registration
  ---
  duration_ms: 515.788926
  type: 'test'
  ...
1..35
# tests 35
# suites 0
# pass 35
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 2710.054916
```
