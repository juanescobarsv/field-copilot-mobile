# ADR verified-bugs: sync cursor and extraction queue

## vb-1 Sequence order equals commit order

A push takes a transaction-level advisory lock just before it writes its rows and holds it until commit. Without it, a pull could store a cursor more than 100 values past a row that was not committed yet, and the device never saw that row. The lock covers only the last part of a push, and a push locks its rows first, so two pushes cannot deadlock on it. Rejected: filtering pulls by `pg_snapshot_xmin`, which needs a transaction id on every row.

## vb-2 A device does not re-read a server whose database was replaced (open)

The cursor of a device can be ahead of a new, empty or freshly seeded database. Such a device keeps its records and its edits still go up, but it does not see the new records until their sequence values come within 100 of its cursor. Rejected: re-reading from 0 when the server is behind. An accepted edit has left the outbox, so the device may hold the last copy, and the re-read replaced it with seed text or with an empty record.

Limit, also before this change: a device pulls from `cursor - 100`, so a record of the new database above that point does replace the local one. This is always so when the cursor is at most 100, or when an upgrade from a version without `observed_hlc` clears it. A safe fix needs a database id and a way to send the local values again.

## vb-3 The extraction queue holds a whole capture

A capture recorded offline arrives in one burst, and live speech sends many partials. With 8 places, sentences and even `end` were dropped behind a slow call. The queue now holds start, 50 segments and end, and a waiting partial is replaced by the next one instead of taking another place.
