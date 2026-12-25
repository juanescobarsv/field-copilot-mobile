# offline-data-safety

- Reproduced six review findings with failing tests first, then fixed them: remote time never reached the device clock, one outage emptied the capture queue, dictation and network drops skipped the queue, a wrong clock blocked sync in both directions, Discard did nothing and Accept replaced notes, and the conflict log missed and invented conflicts.
- The exactly-once property suite now gives each device its own clock (3 minutes slow or fast, or a day ahead) and checks edit order and the conflict log. Three new planted bugs (`ignoreRemoteClock`, `keepWrongClock`, `forgetSeen`) make it fail.
- The property suite had dropped the new `node` argument in its own transport wrapper. The public demo wrapper had the same mistake; both are fixed and the demo wrapper has a test.
- Three old tests asserted that a capture leaves the queue when extraction starts. They now assert that it stays until Accept.
- Dictation was tested with a fake speech module only, not on a device.
