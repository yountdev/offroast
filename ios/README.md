# Off Roast for iOS

SwiftUI client for the `/api/v1` API in `docs/ios-api.md`. The Xcode project is generated from `project.yml` with [XcodeGen](https://github.com/yonaskolb/XcodeGen) and isn't committed.

## Run in the simulator

Needs Xcode 27 and `brew install xcodegen`.

```sh
ios/scripts/run-sim.sh            # first available "iPhone NN Pro"
ios/scripts/run-sim.sh "iPhone 18"
```

The script generates the project, builds Debug, boots the simulator, opens Device Hub and launches the app.

## Local server

Debug builds call `API_BASE_URL` from `project.yml`. Start the dev server so the simulator can reach it:

```sh
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=talos.local npm run dev -- --host 0.0.0.0
```

Email sign-in needs `APPLE_APP_IDS`, so locally you sign in with a bearer token instead. Paste it in the Development section of the sign-in screen, or pass it at launch:

```sh
xcrun simctl launch --terminate-running-process booted app.offroast.ios -devToken <token>
```
