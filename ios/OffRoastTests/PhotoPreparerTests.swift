import Foundation
import ImageIO
import Testing
import UIKit

@testable import OffRoast

@Suite("Photo preparation")
struct PhotoPreparerTests {
    @Test func preparedJPEGDropsLocationMetadata() async throws {
        let input = try photoWithGPS()
        let output = try await PhotoPreparer.jpeg(from: input)
        #expect(try properties(of: output)[kCGImagePropertyGPSDictionary as String] == nil)
    }

    @Test func preparedJPEGFitsTheLongestSideLimit() async throws {
        let output = try await PhotoPreparer.jpeg(from: photoWithGPS())
        let props = try properties(of: output)
        let width = try #require(props[kCGImagePropertyPixelWidth as String] as? Int)
        let height = try #require(props[kCGImagePropertyPixelHeight as String] as? Int)
        #expect(max(width, height) <= Int(PhotoPreparer.maxDimension))
    }

    @Test func preparedJPEGFitsTheUploadLimit() async throws {
        let output = try await PhotoPreparer.jpeg(from: photoWithGPS())
        #expect(output.count <= PhotoPreparer.maxBytes)
    }

    @Test func bytesThatAreNotAnImageAreUnreadable() async throws {
        await #expect(throws: PhotoPreparer.Failure.unreadable) {
            _ = try await PhotoPreparer.jpeg(from: Data("not an image".utf8))
        }
    }

    @Test func preparedJPEGFromUIImageFitsLimitsAndDropsMetadata() async throws {
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: 3000, height: 2000), format: format).image { context in
            UIColor.blue.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 3000, height: 2000))
        }

        let output = try await PhotoPreparer.jpeg(from: image)
        let props = try properties(of: output)
        let width = try #require(props[kCGImagePropertyPixelWidth as String] as? Int)
        let height = try #require(props[kCGImagePropertyPixelHeight as String] as? Int)
        #expect(max(width, height) <= Int(PhotoPreparer.maxDimension))
        #expect(output.count <= PhotoPreparer.maxBytes)
        #expect(props[kCGImagePropertyGPSDictionary as String] == nil)
    }

    @Test func emptyUIImageIsUnreadable() async throws {
        await #expect(throws: PhotoPreparer.Failure.unreadable) {
            _ = try await PhotoPreparer.jpeg(from: UIImage())
        }
    }

    /// A 3000x2000 JPEG with GPS EXIF, so the tests above only pass if the preparer strips it.
    private func photoWithGPS() throws -> Data {
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: 3000, height: 2000), format: format).image { context in
            UIColor.orange.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 3000, height: 2000))
        }
        let cgImage = try #require(image.cgImage)

        let data = NSMutableData()
        let destination = try #require(CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil))
        let gps: [CFString: Any] = [
            kCGImagePropertyGPSLatitude: 40.0,
            kCGImagePropertyGPSLatitudeRef: "N",
            kCGImagePropertyGPSLongitude: 105.0,
            kCGImagePropertyGPSLongitudeRef: "W",
        ]
        CGImageDestinationAddImage(destination, cgImage, [kCGImagePropertyGPSDictionary: gps] as CFDictionary)
        #expect(CGImageDestinationFinalize(destination))

        let input = data as Data
        #expect(try properties(of: input)[kCGImagePropertyGPSDictionary as String] != nil)
        return input
    }

    private func properties(of data: Data) throws -> [String: Any] {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        return try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any])
    }
}
