import CryptoKit
import Foundation
import ImageIO
import OSLog
import UIKit

/// Loads bag photos, which need the bearer token, and keeps them in memory and on disk.
/// Each fetch revalidates with the stored ETag, so a 304 costs no image bytes.
actor BagImageLoader {
    static let shared = BagImageLoader()
    /// Bounds decoded bitmap memory in `NSCache` (e.g. ~200 list thumbnails or 2 full-resolution photos).
    static let defaultMemoryCostLimit = 32 * 1024 * 1024

    private let memory = NSCache<NSString, UIImage>()
    private let directory: URL
    private let writeData: @Sendable (Data, URL) throws -> Void
    private let removeDirectory: @Sendable (URL) throws -> Void
    private let listDirectory: @Sendable (URL) throws -> [String]
    private var inFlight: [String: Task<UIImage?, Never>] = [:]
    /// Per-bag disk file index (including `.etag` sidecars), populated lazily once from `directory`.
    private var filesByBag: [Int: Set<String>]?
    /// Bumped by `removeAll()`, so a download that started before it can't write afterward.
    private(set) var generation = 0

    var memoryCostLimit: Int { memory.totalCostLimit }

    init(
        directory: URL = .cachesDirectory.appending(path: "BagImages", directoryHint: .isDirectory),
        memoryCostLimit: Int = BagImageLoader.defaultMemoryCostLimit,
        listDirectory: @escaping @Sendable (URL) throws -> [String] = {
            try FileManager.default.contentsOfDirectory(atPath: $0.path())
        },
        writeData: @escaping @Sendable (Data, URL) throws -> Void = { data, url in
            try data.write(to: url, options: .atomic)
        },
        removeDirectory: @escaping @Sendable (URL) throws -> Void = {
            try FileManager.default.removeItem(at: $0)
        }
    ) {
        self.directory = directory
        self.listDirectory = listDirectory
        self.writeData = writeData
        self.removeDirectory = removeDirectory
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            Log.images.error(
                "Creating bag image cache directory failed: \(error.localizedDescription, privacy: .private)")
        }
        memory.countLimit = 200
        memory.totalCostLimit = memoryCostLimit
    }

    /// The cached image for this key, without a network request.
    /// Pass `maxPixelSize` for downsampled thumbnails, or `nil` for full resolution.
    func cached(_ key: String, maxPixelSize: Int? = nil) async -> UIImage? {
        let bucket = Self.pixelSizeBucket(for: maxPixelSize)
        let cacheKey = Self.cacheKey(for: key, bucket: bucket)
        if let image = memory.object(forKey: cacheKey as NSString) { return image }
        let startGeneration = generation
        guard let data = readData(at: file(for: key), label: "cached image") else { return nil }
        guard let image = await Self.decode(data, maxPixelSize: bucket),
            startGeneration == generation, !Task.isCancelled
        else { return nil }
        insert(image, forKey: cacheKey)
        return image
    }

    /// The bag's photo. `key` changes whenever the photo does, so an old copy is never shown for a new one.
    /// Pass `maxPixelSize` for downsampled thumbnails, or `nil` for full resolution.
    func image(for bagID: Int, key: String, client: APIClient, maxPixelSize: Int? = nil) async -> UIImage? {
        let bucket = Self.pixelSizeBucket(for: maxPixelSize)
        let cacheKey = Self.cacheKey(for: key, bucket: bucket)
        if let image = memory.object(forKey: cacheKey as NSString) { return image }
        if let task = inFlight[cacheKey] { return await task.value }
        let startGeneration = generation
        let task = Task {
            await fetch(
                bagID: bagID,
                key: key,
                bucket: bucket,
                cacheKey: cacheKey,
                client: client,
                generation: startGeneration
            )
        }
        inFlight[cacheKey] = task
        let image = await task.value
        if startGeneration == generation {
            inFlight[cacheKey] = nil
        }
        return image
    }

    func store(_ data: Data, for key: String, bagID: Int, generation: Int? = nil) async {
        guard generation == nil || generation == self.generation else { return }
        guard let image = await Self.decode(data, maxPixelSize: nil) else { return }
        guard generation == nil || generation == self.generation else { return }
        insert(image, forKey: Self.cacheKey(for: key, bucket: nil))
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
        var clearedDirectory = false
        do {
            try removeDirectory(directory)
            clearedDirectory = true
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            // Directory already absent.
            clearedDirectory = true
        } catch {
            Log.images.error(
                "Removing bag image cache directory failed: \(error.localizedDescription, privacy: .private)")
        }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            Log.images.error(
                "Recreating bag image cache directory failed: \(error.localizedDescription, privacy: .private)")
        }
        filesByBag = clearedDirectory ? [:] : nil
    }

    private func fetch(
        bagID: Int,
        key: String,
        bucket: Int?,
        cacheKey: String,
        client: APIClient,
        generation: Int
    ) async -> UIImage? {
        let onDisk = readData(at: file(for: key), label: "cached image")
        let etag = readETag(at: etagFile(for: key))
        let result: ImageResult
        do throws(APIError) {
            result = try await client.image(for: bagID, etag: onDisk == nil ? nil : etag)
        } catch {
            if error.isCancelled { return nil }
            Log.images.error(
                "Fetching image for bag \(bagID, privacy: .public) failed: \(error.localizedDescription, privacy: .private)"
            )
            guard let onDisk, generation == self.generation, !Task.isCancelled else { return nil }
            guard let image = await Self.decode(onDisk, maxPixelSize: bucket),
                generation == self.generation, !Task.isCancelled
            else { return nil }
            insert(image, forKey: cacheKey)
            return image
        }
        guard generation == self.generation, !Task.isCancelled else { return nil }
        switch result {
        case .notModified:
            guard let onDisk else { return nil }
            guard let image = await Self.decode(onDisk, maxPixelSize: bucket),
                generation == self.generation, !Task.isCancelled
            else { return nil }
            insert(image, forKey: cacheKey)
            return image
        case .image(let data, let etag):
            guard let image = await Self.decode(data, maxPixelSize: bucket),
                generation == self.generation, !Task.isCancelled
            else { return nil }
            insert(image, forKey: cacheKey)
            write(data, etag: etag, key: key, bagID: bagID)
            return image
        case .none:
            return nil
        }
    }

    /// Decodes (and optionally downsamples) and prepares the bitmap off the main thread, so scrolling doesn't stutter.
    @concurrent
    static func decode(_ data: Data, maxPixelSize: Int? = nil) async -> UIImage? {
        if let maxPixelSize, maxPixelSize > 0 {
            guard let image = downsample(data, maxPixelSize: maxPixelSize) else { return nil }
            return await image.byPreparingForDisplay() ?? image
        }
        return await UIImage(data: data)?.byPreparingForDisplay()
    }

    private static func downsample(_ data: Data, maxPixelSize: Int) -> UIImage? {
        let sourceOptions: [CFString: Any] = [
            kCGImageSourceShouldCache: false
        ]
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions as CFDictionary) else {
            return nil
        }
        let thumbnailOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary) else {
            return nil
        }
        return UIImage(cgImage: cgImage)
    }

    /// Rounds positive pixel sizes up to a 64 px bucket so nearby Dynamic Type sizes share a cache entry.
    static func pixelSizeBucket(for maxPixelSize: Int?) -> Int? {
        guard let maxPixelSize, maxPixelSize > 0 else { return nil }
        let step = 64
        return ((maxPixelSize + step - 1) / step) * step
    }

    static func cacheKey(for key: String, bucket: Int?) -> String {
        if let bucket {
            return "\(key)#\(bucket)"
        }
        return "\(key)#full"
    }

    static func byteCost(of image: UIImage) -> Int {
        if let cgImage = image.cgImage {
            return max(1, cgImage.bytesPerRow * cgImage.height)
        }
        let width = Int((image.size.width * image.scale).rounded(.up))
        let height = Int((image.size.height * image.scale).rounded(.up))
        return max(1, width * height * 4)
    }

    private func insert(_ image: UIImage, forKey key: String) {
        memory.setObject(image, forKey: key as NSString, cost: Self.byteCost(of: image))
    }

    private func loadFileIndexIfNeeded() -> [Int: Set<String>]? {
        if let filesByBag { return filesByBag }
        let files: [String]
        do {
            files = try listDirectory(directory)
        } catch let error as CocoaError where error.code == .fileNoSuchFile || error.code == .fileReadNoSuchFile {
            files = []
        } catch {
            Log.images.error(
                "Listing bag image cache directory failed: \(error.localizedDescription, privacy: .private)")
            return nil
        }
        var index: [Int: Set<String>] = [:]
        for name in files {
            if let bagID = Self.bagID(inFileName: name) {
                index[bagID, default: []].insert(name)
            }
        }
        filesByBag = index
        return index
    }

    /// Writes the photo and drops any older photo of the same bag, so the disk cache holds one per bag.
    private func write(_ data: Data, etag: String?, key: String, bagID: Int) {
        let baseName = Self.name(for: key)
        do {
            try writeData(data, directory.appending(path: baseName))
            filesByBag?[bagID, default: []].insert(baseName)
        } catch {
            Log.images.error(
                "Writing cached image for bag \(bagID, privacy: .public) failed: \(error.localizedDescription, privacy: .private)"
            )
            return
        }
        if let etag {
            let etagName = baseName + ".etag"
            do {
                try etag.write(to: directory.appending(path: etagName), atomically: true, encoding: .utf8)
                filesByBag?[bagID, default: []].insert(etagName)
            } catch {
                Log.images.error(
                    "Writing cached ETag for bag \(bagID, privacy: .public) failed: \(error.localizedDescription, privacy: .private)"
                )
            }
        }
        prune(bagID: bagID, keeping: key)
    }

    private func prune(bagID: Int, keeping key: String?) {
        guard var index = loadFileIndexIfNeeded(), var names = index[bagID], !names.isEmpty else { return }
        let kept = key.map(Self.name(for:))
        for name in names where !(kept.map(name.hasPrefix) ?? false) {
            do {
                try FileManager.default.removeItem(at: directory.appending(path: name))
                names.remove(name)
            } catch let error as CocoaError where error.code == .fileNoSuchFile {
                names.remove(name)
            } catch {
                Log.images.error(
                    "Removing stale cached image for bag \(bagID, privacy: .public) failed: \(error.localizedDescription, privacy: .private)"
                )
            }
        }
        if names.isEmpty {
            index.removeValue(forKey: bagID)
        } else {
            index[bagID] = names
        }
        filesByBag = index
    }

    private func readData(at url: URL, label: String) -> Data? {
        do {
            return try Data(contentsOf: url)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return nil
        } catch {
            Log.images.error(
                "Reading \(label, privacy: .public) failed: \(error.localizedDescription, privacy: .private)")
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

    private static func bagID(inFileName name: String) -> Int? {
        guard let dash = name.firstIndex(of: "-") else { return nil }
        return Int(name[..<dash])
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
        guard let image = UIImage(data: data) else { throw .unreadable }
        return try await jpeg(from: image)
    }

    /// Redraws and compresses an already-decoded image off the main thread, keeping only its pixels.
    @concurrent
    static func jpeg(from image: UIImage) async throws(Failure) -> Data {
        guard image.size.width > 0, image.size.height > 0 else { throw .unreadable }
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
