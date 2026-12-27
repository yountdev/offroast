import Foundation
import UIKit

/// Loads bag photos, which need the bearer token, and keeps them in memory and on disk.
/// Each fetch revalidates with the stored ETag, so a 304 costs no image bytes.
actor BagImageLoader {
    static let shared = BagImageLoader()

    private let memory = NSCache<NSString, UIImage>()
    private let directory: URL
    private var inFlight: [String: Task<UIImage?, Never>] = [:]

    init(directory: URL = .cachesDirectory.appending(path: "BagImages", directoryHint: .isDirectory)) {
        self.directory = directory
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        memory.countLimit = 200
    }

    /// The cached image for this key, without a network request.
    func cached(_ key: String) -> UIImage? {
        if let image = memory.object(forKey: key as NSString) { return image }
        guard let data = try? Data(contentsOf: file(for: key)), let image = UIImage(data: data) else { return nil }
        memory.setObject(image, forKey: key as NSString)
        return image
    }

    /// The bag's photo. `key` changes whenever the photo does, so an old copy is never shown for a new one.
    func image(for bagID: Int, key: String, client: APIClient) async -> UIImage? {
        if let image = memory.object(forKey: key as NSString) { return image }
        if let task = inFlight[key] { return await task.value }
        let task = Task { await fetch(bagID: bagID, key: key, client: client) }
        inFlight[key] = task
        let image = await task.value
        inFlight[key] = nil
        return image
    }

    func store(_ data: Data, for key: String) {
        guard let image = UIImage(data: data) else { return }
        memory.setObject(image, forKey: key as NSString)
        try? data.write(to: file(for: key), options: .atomic)
    }

    func removeAll() {
        memory.removeAllObjects()
        try? FileManager.default.removeItem(at: directory)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    private func fetch(bagID: Int, key: String, client: APIClient) async -> UIImage? {
        let onDisk = try? Data(contentsOf: file(for: key))
        let etag = try? String(contentsOf: etagFile(for: key), encoding: .utf8)
        guard let result = try? await client.image(for: bagID, etag: onDisk == nil ? nil : etag) else {
            return onDisk.flatMap(UIImage.init(data:))
        }
        switch result {
        case .notModified:
            guard let onDisk, let image = UIImage(data: onDisk) else { return nil }
            memory.setObject(image, forKey: key as NSString)
            return image
        case .image(let data, let etag):
            guard let image = await Self.decode(data) else { return nil }
            memory.setObject(image, forKey: key as NSString)
            try? data.write(to: file(for: key), options: .atomic)
            if let etag { try? etag.write(to: etagFile(for: key), atomically: true, encoding: .utf8) }
            return image
        case .none:
            return nil
        }
    }

    /// Decodes and prepares the bitmap off the main thread, so scrolling doesn't stutter.
    @concurrent
    private static func decode(_ data: Data) async -> UIImage? {
        await UIImage(data: data)?.byPreparingForDisplay()
    }

    private func file(for key: String) -> URL {
        directory.appending(path: Self.safe(key))
    }

    private func etagFile(for key: String) -> URL {
        directory.appending(path: Self.safe(key) + ".etag")
    }

    private static func safe(_ key: String) -> String {
        String(key.map { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "." ? $0 : "_" })
    }
}

/// Turns a picked photo into a JPEG the server takes: no HEIC, at most 5 MB.
nonisolated enum PhotoPreparer {
    static let maxBytes = 5 * 1024 * 1024
    static let maxDimension: CGFloat = 2048

    enum Failure: Error { case unreadable, tooLarge }

    @concurrent
    static func jpeg(from data: Data) async throws(Failure) -> Data {
        guard let image = UIImage(data: data) else { throw .unreadable }
        let scale = min(1, maxDimension / max(image.size.width, image.size.height))
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        for quality in [0.85, 0.7, 0.55, 0.4] {
            if let jpeg = resized.jpegData(compressionQuality: quality), jpeg.count <= maxBytes {
                return jpeg
            }
        }
        throw .tooLarge
    }
}
