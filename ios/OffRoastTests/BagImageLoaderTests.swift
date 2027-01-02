import Foundation
import Testing
import UIKit

@testable import OffRoast

@Suite("Bag image cache", .serialized)
struct BagImageLoaderTests {
    @Test func fileNamesKeepTheBagIDAndDropPathParts() {
        let name = BagImageLoader.name(for: "users/1/images/bags/5-abc.jpg")
        #expect(name.hasPrefix("5-"))

        let hostile = BagImageLoader.name(for: "../../etc/passwd")
        #expect(!hostile.contains("/"))
        #expect(!hostile.contains(".."))
    }

    @Test func storingAPhotoMakesItCached() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let loader = BagImageLoader(directory: directory)

        await loader.store(tinyPNG(), for: "users/1/images/bags/5-abc.jpg", bagID: 5)
        let image = await loader.cached("users/1/images/bags/5-abc.jpg")
        #expect(image != nil)
    }

    @Test func storingANewPhotoReplacesTheBagsOldFile() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let loader = BagImageLoader(directory: directory)
        let oldKey = "users/1/images/bags/5-old.jpg"
        let newKey = "users/1/images/bags/5-new.jpg"

        await loader.store(tinyPNG(), for: oldKey, bagID: 5)
        await loader.store(tinyPNG(), for: newKey, bagID: 5)

        let files = try bagFiles(in: directory, bagID: 5)
        #expect(files.count == 1)
        #expect(!files.contains(BagImageLoader.name(for: oldKey)))
        #expect(files.contains(BagImageLoader.name(for: newKey)))
    }

    @Test func removingABagKeepsOtherBags() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let loader = BagImageLoader(directory: directory)

        await loader.store(tinyPNG(), for: "users/1/images/bags/5-abc.jpg", bagID: 5)
        await loader.store(tinyPNG(), for: "users/1/images/bags/6-def.jpg", bagID: 6)
        await loader.remove(bagID: 5)

        #expect(try bagFiles(in: directory, bagID: 5).isEmpty)
        #expect(try bagFiles(in: directory, bagID: 6).count == 1)
    }

    @Test func removeAllClearsMemoryAndDisk() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let loader = BagImageLoader(directory: directory)
        let key = "users/1/images/bags/5-abc.jpg"

        await loader.store(tinyPNG(), for: key, bagID: 5)
        await loader.removeAll()

        let image = await loader.cached(key)
        #expect(image == nil)
        #expect(try FileManager.default.contentsOfDirectory(atPath: directory.path()).isEmpty)
    }

    @Test func aPhotoFromBeforeRemoveAllIsNotStored() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let loader = BagImageLoader(directory: directory)
        let generation = await loader.generation

        await loader.removeAll()
        await loader.store(tinyPNG(), for: "users/1/images/bags/5-abc.jpg", bagID: 5, generation: generation)

        #expect(try FileManager.default.contentsOfDirectory(atPath: directory.path()).isEmpty)
    }

    @Test func downsamplesThumbnailsAndKeepsFullResolutionSeparate() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let loader = BagImageLoader(directory: directory)
        let key = "users/1/images/bags/5-large.png"

        await loader.store(photoPNG(width: 600, height: 400), for: key, bagID: 5)

        let thumbnail = try #require(await loader.cached(key, maxPixelSize: 128))
        let thumbCG = try #require(thumbnail.cgImage)
        #expect(max(thumbCG.width, thumbCG.height) <= 128)
        #expect(max(thumbCG.width, thumbCG.height) > 0)

        let full = try #require(await loader.cached(key, maxPixelSize: nil))
        let fullCG = try #require(full.cgImage)
        #expect(max(fullCG.width, fullCG.height) == 600)

        // Remove the disk copy to verify both sizes stay cached in memory without overwriting each other.
        try FileManager.default.removeItem(at: directory.appending(path: BagImageLoader.name(for: key)))

        let cachedThumb = try #require(await loader.cached(key, maxPixelSize: 128))
        let cachedFull = try #require(await loader.cached(key, maxPixelSize: nil))
        #expect(try #require(cachedThumb.cgImage).width == thumbCG.width)
        #expect(try #require(cachedFull.cgImage).width == fullCG.width)
    }

    @Test func memoryCacheEnforcesByteCostLimit() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }

        let defaultLoader = BagImageLoader(directory: directory)
        #expect(await defaultLoader.memoryCostLimit == BagImageLoader.defaultMemoryCostLimit)
        #expect(await defaultLoader.memoryCostLimit > 0)

        // Each 200x200 bitmap is at least 160 KB; a 200 KB budget can hold at most one.
        let boundedLoader = BagImageLoader(directory: directory, memoryCostLimit: 200_000)
        let keys = [
            "users/1/images/bags/1-a.png",
            "users/1/images/bags/2-b.png",
            "users/1/images/bags/3-c.png",
        ]
        let data = photoPNG(width: 200, height: 200)
        for (index, key) in keys.enumerated() {
            await boundedLoader.store(data, for: key, bagID: index + 1)
            try FileManager.default.removeItem(at: directory.appending(path: BagImageLoader.name(for: key)))
        }

        var residentCount = 0
        for key in keys {
            if await boundedLoader.cached(key) != nil {
                residentCount += 1
            }
        }
        #expect(residentCount < keys.count)
    }

    @Test func hydratingManyBagsScansDirectoryAtMostOnceAndPrunesOldFiles() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        // Seed a pre-existing file from a previous launch to verify the lazy initial scan discovers and prunes it.
        let preExistingKey = "users/1/images/bags/5-stale.png"
        try tinyPNG().write(to: directory.appending(path: BagImageLoader.name(for: preExistingKey)))

        let counter = DirectoryScanCounter()
        let loader = BagImageLoader(directory: directory) { url in
            counter.increment()
            return try FileManager.default.contentsOfDirectory(atPath: url.path())
        }

        for bagID in 1...15 {
            await loader.store(tinyPNG(), for: "users/1/images/bags/\(bagID)-v1.png", bagID: bagID)
        }
        await loader.store(tinyPNG(), for: "users/1/images/bags/5-v2.png", bagID: 5)
        await loader.store(tinyPNG(), for: "users/1/images/bags/6-v2.png", bagID: 6)
        await loader.remove(bagID: 7)

        #expect(counter.value == 1)
        #expect(try bagFiles(in: directory, bagID: 5) == [BagImageLoader.name(for: "users/1/images/bags/5-v2.png")])
        #expect(try bagFiles(in: directory, bagID: 6) == [BagImageLoader.name(for: "users/1/images/bags/6-v2.png")])
        #expect(try bagFiles(in: directory, bagID: 7).isEmpty)
    }

    @Test func transientListDirectoryFailureRetriesOnNextCall() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let staleKey = "users/1/images/bags/5-stale.png"
        try tinyPNG().write(to: directory.appending(path: BagImageLoader.name(for: staleKey)))

        let counter = DirectoryScanCounter()
        let loader = BagImageLoader(directory: directory) { url in
            let attempt = counter.increment()
            if attempt == 1 {
                throw CocoaError(.fileReadUnknown)
            }
            return try FileManager.default.contentsOfDirectory(atPath: url.path())
        }

        await loader.remove(bagID: 5)
        #expect(counter.value == 1)
        #expect(try bagFiles(in: directory, bagID: 5) == [BagImageLoader.name(for: staleKey)])

        await loader.remove(bagID: 5)
        #expect(counter.value == 2)
        #expect(try bagFiles(in: directory, bagID: 5).isEmpty)

        await loader.remove(bagID: 5)
        #expect(counter.value == 2)
    }

    @Test func failedImageWritePreservesPreviousCachedPhotoWithoutWritingETag() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let oldKey = "users/1/images/bags/5-old.png"
        let newKey = "users/1/images/bags/5-new.png"
        let oldName = BagImageLoader.name(for: oldKey)
        let newName = BagImageLoader.name(for: newKey)
        let writeAttempts = DirectoryScanCounter()
        let loader = BagImageLoader(
            directory: directory,
            writeData: { data, url in
                if writeAttempts.increment() == 2 {
                    throw CocoaError(.fileWriteOutOfSpace)
                }
                try data.write(to: url, options: .atomic)
            }
        )

        await loader.store(tinyPNG(), for: oldKey, bagID: 5)
        #expect(try bagFiles(in: directory, bagID: 5) == [oldName])

        let client = APIClient(
            baseURL: URL(string: "https://api.test/")!,
            token: "t",
            session: ImageStubProtocol.install { _ in
                (200, ["ETag": "\"etag-new\""], tinyPNG())
            }
        )
        let fetched = await loader.image(for: 5, key: newKey, client: client)
        #expect(fetched != nil)

        let entries = try FileManager.default.contentsOfDirectory(atPath: directory.path())
        #expect(entries.contains(oldName))
        #expect(!entries.contains(newName))
        #expect(!entries.contains(newName + ".etag"))
    }

    @Test func failedRemoveAllLeavesSurvivingFilesPrunableByRemove() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let key = "users/1/images/bags/5-v1.png"
        let loader = BagImageLoader(
            directory: directory,
            removeDirectory: { _ in
                throw CocoaError(.fileWriteNoPermission)
            }
        )

        await loader.store(tinyPNG(), for: key, bagID: 5)
        #expect(try bagFiles(in: directory, bagID: 5) == [BagImageLoader.name(for: key)])

        await loader.removeAll()
        #expect(try bagFiles(in: directory, bagID: 5) == [BagImageLoader.name(for: key)])

        await loader.remove(bagID: 5)
        #expect(try bagFiles(in: directory, bagID: 5).isEmpty)
    }

    @Test func notModifiedAndOfflineFallbackDecodeAtRequestedSize() async throws {
        let directory = makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let key = "users/1/images/bags/5-photo.png"
        let baseName = BagImageLoader.name(for: key)
        try photoPNG(width: 600, height: 400).write(to: directory.appending(path: baseName))
        try "\"etag-v1\"".write(to: directory.appending(path: baseName + ".etag"), atomically: true, encoding: .utf8)

        let notModifiedClient = APIClient(
            baseURL: URL(string: "https://api.test/")!,
            token: "t",
            session: ImageStubProtocol.install { _ in (304, [:], Data()) }
        )
        let loader304 = BagImageLoader(directory: directory)
        let image304 = try #require(
            await loader304.image(for: 5, key: key, client: notModifiedClient, maxPixelSize: 128))
        let cg304 = try #require(image304.cgImage)
        #expect(max(cg304.width, cg304.height) <= 128)

        let failingClient = APIClient(
            baseURL: URL(string: "https://api.test/")!,
            token: "t",
            session: ImageStubProtocol.install { _ in (500, [:], Data()) }
        )
        let loaderOffline = BagImageLoader(directory: directory)
        let imageOffline = try #require(
            await loaderOffline.image(for: 5, key: key, client: failingClient, maxPixelSize: 128))
        let cgOffline = try #require(imageOffline.cgImage)
        #expect(max(cgOffline.width, cgOffline.height) <= 128)
    }

    private func makeDirectory() -> URL {
        FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    }

    private func bagFiles(in directory: URL, bagID: Int) throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: directory.path()).filter {
            $0.hasPrefix("\(bagID)-") && !$0.hasSuffix(".etag")
        }
    }

    private nonisolated func tinyPNG() -> Data {
        photoPNG(width: 4, height: 4)
    }

    private nonisolated func photoPNG(width: Int, height: Int) -> Data {
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).pngData { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
    }
}

private nonisolated final class DirectoryScanCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0

    @discardableResult
    func increment() -> Int {
        lock.withLock {
            count += 1
            return count
        }
    }

    var value: Int {
        lock.withLock { count }
    }
}

private nonisolated final class ImageStubProtocol: URLProtocol, @unchecked Sendable {
    typealias Handler = @Sendable (URLRequest) -> (status: Int, headers: [String: String], body: Data)

    private static let lock = NSLock()
    nonisolated(unsafe) private static var handler: Handler?

    static func install(_ handler: @escaping Handler) -> URLSession {
        lock.withLock { ImageStubProtocol.handler = handler }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ImageStubProtocol.self]
        return URLSession(configuration: configuration)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let current = ImageStubProtocol.lock.withLock { ImageStubProtocol.handler }
        guard let current, let url = request.url else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let (status, headers, body) = current(request)
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
