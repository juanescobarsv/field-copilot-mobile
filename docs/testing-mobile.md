# Testing mobile without a device farm

No EAS, Appetize or third-party device hosting. Three layers cover the app.

| Layer              | Where                               | Runs in CI | What it proves                                                    |
| ------------------ | ----------------------------------- | ---------- | ----------------------------------------------------------------- |
| Unit and component | `apps/mobile/__tests__` (jest-expo) | yes        | screens, store, sync client, offline queue, Maestro flow validity |
| Web e2e            | `e2e/` (Playwright, axe)            | yes        | the same Expo Router app exported for web, light and dark         |
| Native flows       | `apps/mobile/maestro/*.yaml`        | no         | the app on a local iOS simulator or Android emulator              |

## Maestro flows

- `dictate-fixture.yaml`: play the "Condenser fan motor" transcript fixture, edit the title, accept.
- `offline-edit-sync.yaml`: go offline, play a fixture (queued), reconnect, accept, open the sync log.
- `records-search.yaml`: search records, see the empty result, clear the query.

Flows select by `testID` (`play-<fixture id>`, `field-<name>`, `accept`, `offline-switch`, `tab-*`, `records-search`) and by visible text. The appId is `dev.fieldcopilot.mobile`, set in `apps/mobile/app.json`.

## Running them

1. Install the Maestro CLI and boot a simulator with a development build of the app installed (`npx expo run:ios`).
2. Start the API (`pnpm --filter @field/api dev`) and run the app against it.
3. `pnpm test:maestro` (`scripts/maestro.sh`).

The script prints `Maestro not run: <reason>` and exits 0 when the CLI or a booted simulator is missing. That output is not a pass.

## What CI checks instead

`apps/mobile/__tests__/maestro.test.ts` checks that each flow has an `appId` equal to `app.json` and steps, and that every `id:` selector is a `testID` in `apps/mobile/src`. It does not execute the flows. `maestro check-syntax` was not run because the CLI is absent (see `docs/build-log/t16.md`).

## Dictation

Speech-to-text is on-device only. Flows and CI use labelled transcript fixtures.
