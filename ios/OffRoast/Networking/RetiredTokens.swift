import Synchronization

/// Tokens this phone has stopped using. A request still on its way with one gets a 401,
/// which says nothing about the session that replaced it.
nonisolated enum RetiredTokens {
    private static let tokens = Mutex<Set<String>>([])

    static func retire(_ token: String) { tokens.withLock { _ = $0.insert(token) } }
    static func revive(_ token: String) { tokens.withLock { _ = $0.remove(token) } }
    static func contains(_ token: String) -> Bool { tokens.withLock { $0.contains(token) } }
}
