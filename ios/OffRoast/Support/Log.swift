import OSLog

nonisolated enum Log {
    private static let subsystem = "app.offroast.ios"

    static let app = Logger(subsystem: subsystem, category: "app")
    static let network = Logger(subsystem: subsystem, category: "network")
    static let auth = Logger(subsystem: subsystem, category: "auth")
    static let images = Logger(subsystem: subsystem, category: "images")
    static let photos = Logger(subsystem: subsystem, category: "photos")
    static let help = Logger(subsystem: subsystem, category: "help")
}
