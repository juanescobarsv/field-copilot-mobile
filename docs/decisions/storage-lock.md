# ADR storage-lock: retry the open, and allow one tab

- expo-sqlite on web takes exclusive OPFS access handles for the whole pool, so two tabs cannot share the database.
- Opening retries every error with a short backoff, because the worker passes on only the message and browsers word it differently. Only Chromium's lock message is reported as another tab.
- Rejected: an in-memory database in the second tab. Edits there would look saved and then vanish, which breaks the offline promise.
- Rejected for now: a shared worker or leader election between tabs. It is a larger change than the demo needs.
