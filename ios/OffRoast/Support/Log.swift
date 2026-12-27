import OSLog

nonisolated enum Log {
    static let app = Logger(subsystem: "app.offroast.ios", category: "app")
}
