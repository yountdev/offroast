import SwiftUI

@main
struct OffRoastApp: App {
    @State private var session = SessionStore()

    var body: some Scene {
        WindowGroup {
            Group {
                if session.isSignedIn {
                    BagListView()
                } else {
                    SignInView()
                }
            }
            .environment(session)
            .tint(Theme.accent)
        }
    }
}
