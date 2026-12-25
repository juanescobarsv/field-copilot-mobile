# ADR verified-bugs: sync cursor and extraction queue

## vb-1 Sequence order equals commit order

A push takes a transaction-level advisory lock just before it writes its rows and holds it until commit. Without it, a pull could store a cursor more than 100 values past a row that was not committed yet, and the device never saw that row. The lock covers only the last part of a push, and a push locks its rows first, so two pushes cannot deadlock on it. Rejected: filtering pulls by `pg_snapshot_xmin`, which needs a transaction id on every row.

## vb-2 The pull response carries `head`, the newest sequence value

A device whose cursor is above `head` talks to a new database, so it reads everything again from 0. Before, it kept its old records and never pulled again. Limit: a new database that has already passed the old cursor looks like the old one. A database id would close that gap but needs a migration.

## vb-3 The extraction queue holds a whole capture

A capture recorded offline arrives in one burst, and live speech sends many partials. With 8 places, sentences and even `end` were dropped behind a slow call. The queue now holds start, 50 segments and end, and a waiting partial is replaced by the next one instead of taking another place.
