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
ios/scripts/lint.sh               # check Swift formatting and strict lint rules
ios/scripts/format.sh             # auto-format Swift files in place
```

Set `SIMULATOR_NAME` to pick a device without an argument. Without it or an argument, the scripts use the first available "iPhone NN Pro", then any available iPhone.

`run-sim.sh` generates the project, builds Debug, boots the simulator, opens Device Hub and launches the app. With a token in `OFFROAST_DEV_TOKEN` or `~/.offroast-dev-token`, the app launches signed in to the local server and stays signed in.

`test.sh` runs the unit tests, plus UI tests that drive bag actions against the local server when a token is available. The UI tests undo what they change, and they need at least one open and one sealed bag.

`lint.sh` runs Apple's bundled `swift format` in strict mode against the repository root `.swift-format` (matching CI and the `pre-commit` hook); `format.sh` auto-formats `ios/OffRoast`, `ios/OffRoastTests`, and `ios/OffRoastUITests` in place.

## Local server

Debug builds call `http://talos.local:4321`, set as `API_BASE_URL` in `project.yml`. On another machine, change that value to the Mac running the dev server. Start the dev server so the simulator can reach it:

```sh
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=talos.local npm run dev -- --host 0.0.0.0
```

`--host 0.0.0.0` lets anyone on your network reach the dev server, and with `DEV_BYPASS_AUTH` set it trusts a request that claims to be `localhost`. Use it only on a network you trust.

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

Parity with the website comes first. The screens have been reviewed on the simulator, and orders, email change, device sign-out, deletion and keeping an account have been driven there against a local server.

- Creating an account: built in the app, with the website's terms, spam check and pauses. It needs the `GET /auth/signup` server change deployed, and hasn't been tried against the production spam check.
- Account: a second review before it ships. Sign Out Everywhere revokes devices one at a time.
- Needs the paid Apple Developer Program: passkeys, push notifications and TestFlight.
- Why a bag is Up Next is not shown, matching the website.
- Where the app differs from the website: flavor families and tasting notes share one Stats section, Regions and Producers are left out of Stats, and Origins and Processes start as bars.
