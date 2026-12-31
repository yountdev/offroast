import Foundation
import Testing
import UIKit

@testable import OffRoast

@Suite("Bag image cache")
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

    private func makeDirectory() -> URL {
        FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    }

    private func bagFiles(in directory: URL, bagID: Int) throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: directory.path()).filter {
            $0.hasPrefix("\(bagID)-") && !$0.hasSuffix(".etag")
        }
    }

    private func tinyPNG() -> Data {
        UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).pngData { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
        }
    }
}
