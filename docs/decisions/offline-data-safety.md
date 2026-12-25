# Offline data safety decisions

Fixes for an external code review (2026-12-24). No Postgres migration: the new conflict fields live in the existing `conflict_log.detail` jsonb, and the new device table is created on the device.

## ds-1 Pulled writes advance the device clock

`applyPulled` folds the newest pulled write into the local clock (`observeHlc`), so an edit always orders after every write its author could see. Before this the merge was plain wall-clock last-writer-wins. After an upgrade the device reads every record once, because the old version did not keep what it had observed.

## ds-2 A wrong device clock is corrected, not retried

The 409 `clock_skew` answer now carries `serverTime`. The device gives the refused edits a new time, in the order they were made and above anything it pulled or had accepted, and pushes again under the same mutation ids. Edits inside the 5 minute limit keep their time, because the server may already hold them. Cost: the real time of such an edit is unknown, so it counts as made on arrival and can win over a newer edit. That case is in the conflict log with both values. A failed push no longer stops the pull.

## ds-3 A capture leaves the queue only on Accept or Discard

Replaces t15-2. Every capture, played or dictated, is stored before extraction starts, and dictation is stored phrase by phrase. A failure stops the queue until Retry or the next reconnect, so an outage costs one attempt. A capture started during a review waits its turn instead of replacing the review. Corrections typed into an open review are not stored: after a reload the capture is extracted again.

## ds-4 A conflict means the author had not seen the other value

Each mutation carries `seen`, the newest write to that field the device had pulled. Replacing a value the author had seen is an edit, not a conflict. `GET /api/sync?node=<id>` returns the conflicts on the pulled records in which that device won or lost, so a lost push response or a later overwrite still reaches the loser. Rows logged before this change are not sent: they mix both kinds. Public demo pulls send no id and keep sharing the CDN cache.

## ds-5 Accept adds to notes and keeps the transcript

New notes go below the current ones; replacing them is a separate button. The review shows the current value of each field. The transcript is saved as a normal synced field (P-12).
