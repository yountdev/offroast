# Off Roast for iOS

SwiftUI client for the `/api/v1` API in `docs/ios-api.md`. The Xcode project is generated from `project.yml` with [XcodeGen](https://github.com/yonaskolb/XcodeGen) and isn't committed.

- iOS 27.3 and later, built with Xcode 27.3 (Swift 6.4, Swift 6 language mode)
- Main actor isolation by default with approachable concurrency, typed throws, and `@concurrent` networking
- SwiftData keeps the last bag list, so it shows at launch and offline
- Swift Testing for unit tests

## Run in the simulator

Needs Xcode 27.3 and `brew install xcodegen`.

```sh
ios/scripts/run-sim.sh            # first available "iPhone NN Pro"
ios/scripts/run-sim.sh "iPhone 18"
ios/scripts/test.sh
```

Set `SIMULATOR_NAME` to pick a device without an argument. Without it or an argument, the scripts use the first available "iPhone NN Pro", then any available iPhone.

`run-sim.sh` generates the project, builds Debug, boots the simulator, opens Device Hub and launches the app. With a token in `OFFROAST_DEV_TOKEN` or `~/.offroast-dev-token`, the app launches signed in to the local server and stays signed in.

`test.sh` runs the unit tests, plus UI tests that drive bag actions against the local server when a token is available. The UI tests undo what they change, and they need at least one open and one sealed bag.

## Local server

Debug builds call `http://talos.local:4321`, set as `API_BASE_URL` in `project.yml`. On another machine, change that value to the Mac running the dev server. Start the dev server so the simulator can reach it:

```sh
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=talos.local npm run dev -- --host 0.0.0.0
```

Email sign-in in apps needs `APPLE_APP_IDS`. Add any valid value to `.dev.vars`, such as `APPLE_APP_IDS=DEVTEAM000.app.offroast.ios`, and the sign-in code prints in the dev server's output.

You can also sign in with a bearer token. Paste it in the Development section of the sign-in screen, or pass it at launch:

```sh
xcrun simctl launch --terminate-running-process booted app.offroast.ios -devToken <token>
```

## Install on an iPhone

```sh
ios/scripts/run-device.sh <device name or UDID>
```

This builds Release, which uses the production server. With a free Apple team the install expires after 7 days.

## Open work

Parity with the website comes first.

- Settings: account actions, rest window lengths, lists and tasting note families, price tracking (optional), data export.
- Data export screen. `GET /api/v1/export` is on `main` but needs a deploy.
- Weight presets: use `weight_presets` from `GET /options` in Add Bag, as the website does.
- View a bag photo full size.
- Name the roaster with the bag in messages that don't show it separately, such as undo banners.
- Note editor: live formatting and list continuation.
- Explain the Up Next pick, clearer Put Back wording, show why a note failed to save, search across tabs.
- Tests for `SessionStore` and `BagStore`.
