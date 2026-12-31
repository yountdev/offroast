import CryptoKit
import Foundation
import OSLog
import UIKit

/// Loads bag photos, which need the bearer token, and keeps them in memory and on disk.
/// Each fetch revalidates with the stored ETag, so a 304 costs no image bytes.
actor BagImageLoader {
    static let shared = BagImageLoader()

    private let memory = NSCache<NSString, UIImage>()
    private let directory: URL
    private var inFlight: [String: Task<UIImage?, Never>] = [:]
    /// Bumped by `removeAll()`, so a download that started before it can't write afterward.
    private(set) var generation = 0

    init(directory: URL = .cachesDirectory.appending(path: "BagImages", directoryHint: .isDirectory)) {
        self.directory = directory
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            Log.images.error("Creating bag image cache directory failed: \(error.localizedDescription, privacy: .private)")
        }
        memory.countLimit = 200
    }

    /// The cached image for this key, without a network request.
    func cached(_ key: String) -> UIImage? {
        if let image = memory.object(forKey: key as NSString) { return image }
        guard let data = readData(at: file(for: key), label: "cached image"), let image = UIImage(data: data) else { return nil }
        memory.setObject(image, forKey: key as NSString)
        return image
    }

    /// The bag's photo. `key` changes whenever the photo does, so an old copy is never shown for a new one.
    func image(for bagID: Int, key: String, client: APIClient) async -> UIImage? {
        if let image = memory.object(forKey: key as NSString) { return image }
        if let task = inFlight[key] { return await task.value }
        let task = Task { await fetch(bagID: bagID, key: key, client: client, generation: generation) }
        inFlight[key] = task
        let image = await task.value
        inFlight[key] = nil
        return image
    }

    func store(_ data: Data, for key: String, bagID: Int, generation: Int? = nil) {
        guard generation == nil || generation == self.generation, let image = UIImage(data: data) else { return }
        memory.setObject(image, forKey: key as NSString)
        write(data, etag: nil, key: key, bagID: bagID)
    }

    /// Drops the bag's files on disk, for when its photo is removed.
    func remove(bagID: Int) {
        prune(bagID: bagID, keeping: nil)
    }

    func removeAll() {
        generation += 1
        for task in inFlight.values { task.cancel() }
        inFlight.removeAll()
        memory.removeAllObjects()
        do {
            try FileManager.default.removeItem(at: directory)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            // Directory already absent.
        } catch {
            Log.images.error("Removing bag image cache directory failed: \(error.localizedDescription, privacy: .private)")
        }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            Log.images.error("Recreating bag image cache directory failed: \(error.localizedDescription, privacy: .private)")
        }
    }

    private func fetch(bagID: Int, key: String, client: APIClient, generation: Int) async -> UIImage? {
        let onDisk = readData(at: file(for: key), label: "cached image")
        let etag = readETag(at: etagFile(for: key))
        let result: ImageResult
        do throws(APIError) {
            result = try await client.image(for: bagID, etag: onDisk == nil ? nil : etag)
        } catch {
            Log.images.error("Fetching image for bag \(bagID, privacy: .public) failed: \(error.localizedDescription, privacy: .private)")
            return onDisk.flatMap(UIImage.init(data:))
        }
        guard generation == self.generation, !Task.isCancelled else { return nil }
        switch result {
        case .notModified:
            guard let onDisk, let image = UIImage(data: onDisk) else { return nil }
            memory.setObject(image, forKey: key as NSString)
            return image
        case .image(let data, let etag):
            guard let image = await Self.decode(data), generation == self.generation else { return nil }
            memory.setObject(image, forKey: key as NSString)
            write(data, etag: etag, key: key, bagID: bagID)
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

    /// Writes the photo and drops any older photo of the same bag, so the disk cache holds one per bag.
    private func write(_ data: Data, etag: String?, key: String, bagID: Int) {
        do {
            try data.write(to: file(for: key), options: .atomic)
        } catch {
            Log.images.error("Writing cached image for bag \(bagID, privacy: .public) failed: \(error.localizedDescription, privacy: .private)")
        }
        if let etag {
            do {
                try etag.write(to: etagFile(for: key), atomically: true, encoding: .utf8)
            } catch {
                Log.images.error("Writing cached ETag for bag \(bagID, privacy: .public) failed: \(error.localizedDescription, privacy: .private)")
            }
        }
        prune(bagID: bagID, keeping: key)
    }

    private func prune(bagID: Int, keeping key: String?) {
        let kept = key.map(Self.name(for:))
        let files: [String]
        do {
            files = try FileManager.default.contentsOfDirectory(atPath: directory.path())
        } catch {
            Log.images.error("Listing bag image cache for pruning failed: \(error.localizedDescription, privacy: .private)")
            return
        }
        for name in files where name.hasPrefix("\(bagID)-") && !(kept.map(name.hasPrefix) ?? false) {
            do {
                try FileManager.default.removeItem(at: directory.appending(path: name))
            } catch {
                Log.images.error("Removing stale cached image for bag \(bagID, privacy: .public) failed: \(error.localizedDescription, privacy: .private)")
            }
        }
    }

    private func readData(at url: URL, label: String) -> Data? {
        do {
            return try Data(contentsOf: url)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return nil
        } catch {
            Log.images.error("Reading \(label, privacy: .public) failed: \(error.localizedDescription, privacy: .private)")
            return nil
        }
    }

    private func readETag(at url: URL) -> String? {
        do {
            return try String(contentsOf: url, encoding: .utf8)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return nil
        } catch {
            Log.images.error("Reading cached ETag failed: \(error.localizedDescription, privacy: .private)")
            return nil
        }
    }

    private func file(for key: String) -> URL {
        directory.appending(path: Self.name(for: key))
    }

    private func etagFile(for key: String) -> URL {
        directory.appending(path: Self.name(for: key) + ".etag")
    }

    /// Keys look like `users/1/images/bags/5-<uuid>.jpg`. Hashing them keeps file names safe whatever the server sends.
    static func name(for key: String) -> String {
        let digest = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return "\(bagID(in: key) ?? 0)-\(digest)"
    }

    private static func bagID(in key: String) -> Int? {
        key.split(separator: "/").last?.split(separator: "-").first.flatMap { Int($0) }
    }
}

/// Turns a picked photo into a JPEG the server takes: no HEIC, at most 5 MB.
nonisolated enum PhotoPreparer {
    static let maxBytes = 5 * 1024 * 1024
    static let maxDimension: CGFloat = 2048

    enum Failure: Error { case unreadable, tooLarge }

    /// Redrawing the image keeps only its pixels, so location and other EXIF metadata never leave the phone.
    @concurrent
    static func jpeg(from data: Data) async throws(Failure) -> Data {
        guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { throw .unreadable }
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
