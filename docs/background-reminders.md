# Background reminders: test configuration

This feature is not ready for production until the real-service tests below pass.
The scheduler sends an empty signed request; medicine names and patient data
are not sent to QStash or in push payloads.

Server-only configuration: `FIREBASE_SERVICE_ACCOUNT_JSON`,
`QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`,
`QSTASH_REMINDER_CALLBACK_URL`, `WEB_PUSH_PUBLIC_KEY`,
`WEB_PUSH_PRIVATE_KEY`, and `WEB_PUSH_SUBJECT`. Do not put private values in
Git, frontend environment variables, screenshots, or chat. Use a dedicated
least-privilege service account; server credentials bypass Firestore rules.

The QStash helper creates one two-minute schedule, or 720 initial requests per
day. Retries and other QStash traffic consume additional quota. Timing can be
late, and Firestore reads scale with the number of subscriptions and reminders.
Check free-tier usage and limits before enabling. Browser and operating system
notification permissions, network access, and platform delivery policies apply.

Before release, test with non-sensitive synthetic data: schedule a reminder,
close the browser tab, check delivery, mark Taken and Skipped on another device,
verify later deliveries stop, and verify the next day's reminder is not lost.
Test retries, expired subscriptions, logout, account switching, time-zone
changes, and duplicate scheduler invocations. Android must also be tested on a
real phone with its app closed and after reboot. Android checks the day's
Firebase status when an alarm fires after native sign-in. This path is not yet
verified on a phone. If the native session or network is unavailable, it falls
back to the locally saved status, which can lag behind a change on the website.
