import BackgroundTasks
import Foundation
import OSLog

/// Background app refresh keeps the cache current so the list is fresh when the app opens.
enum BackgroundRefresh {
    static let identifier = "app.offroast.ios.refresh"

    static func schedule() async {
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = .now.addingTimeInterval(60 * 60)
        do {
            try await BGTaskScheduler.shared.submitTaskRequest(request)
        } catch {
            // The simulator and devices with Background App Refresh off refuse this.
            Log.app.info("Background refresh not scheduled: \(error)")
        }
    }
}
