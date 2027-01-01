import Foundation
import OSLog

/// A help topic or the privacy policy.
nonisolated enum HelpPage: Hashable, Identifiable, Sendable {
    case topic(String)
    case privacy

    var id: Self { self }

    var markdownPath: String {
        switch self {
        case .topic(let slug): "help/\(slug).md"
        case .privacy: "privacy.md"
        }
    }

    var webPath: String {
        switch self {
        case .topic(let slug): "help/\(slug)"
        case .privacy: "privacy"
        }
    }

    /// The native page a link leads to, if it's one of the website's help or privacy pages.
    init?(link: URL, site: URL) {
        // The server writes absolute links to the live site, whichever server the app is using.
        guard link.host() == site.host() || link.host() == "offroast.app" else { return nil }
        let path = link.path()
        if path == "/privacy" || path == "/privacy.md" {
            self = .privacy
        } else if let match = path.wholeMatch(of: /\/help\/([\w-]+)(\.md)?/) {
            self = .topic(String(match.1))
        } else {
            return nil
        }
    }
}

nonisolated struct HelpIndex: Decodable, Equatable, Sendable {
    struct Topic: Decodable, Equatable, Sendable {
        let slug: String
        let title: String
        let summary: String
    }

    struct Group: Decodable, Equatable, Sendable {
        let label: String
        let topics: [Topic]
    }

    let groups: [Group]
}

/// Fetches help from the website and keeps the last copy for when there's no connection. No sign-in needed.
nonisolated struct HelpLibrary: Sendable {
    var baseURL = APIClient.configuredBaseURL
    var session: URLSession = .shared
    var folder = URL.applicationSupportDirectory.appending(path: "Help")

    static let indexPath = "help/topics.json"

    func saved(_ path: String) -> Data? {
        do {
            return try Data(contentsOf: file(path))
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return nil
        } catch {
            Log.help.error(
                "Reading cached help \(path, privacy: .public) failed: \(error.localizedDescription, privacy: .private)"
            )
            return nil
        }
    }

    @concurrent
    func fetch(_ path: String) async throws -> Data {
        let request = URLRequest(url: baseURL.appending(path: path), cachePolicy: .reloadRevalidatingCacheData)
        let (data, response) = try await session.data(for: request)
        // A sign-in or error page is HTML, and must not replace a good copy.
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.mimeType != "text/html" else {
            throw URLError(.badServerResponse)
        }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: file(path), options: .atomic)
        } catch {
            Log.help.error(
                "Saving cached help \(path, privacy: .public) failed: \(error.localizedDescription, privacy: .private)")
        }
        return data
    }

    private func file(_ path: String) -> URL {
        folder.appending(path: path.replacing("/", with: "-"))
    }
}
