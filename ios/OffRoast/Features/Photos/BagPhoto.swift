import SwiftUI

/// A bag's photo, or a quiet placeholder when it has none.
struct BagPhoto: View {
    /// Whether lists show thumbnails. Kept on this iPhone.
    static let showsInListsKey = "showsListPhotos"

    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.displayScale) private var displayScale
    let bag: Bag
    var cornerRadius: CGFloat = 12
    var targetSize: CGSize? = nil

    @State private var image: UIImage?

    private nonisolated struct LoadKey: Equatable, Sendable {
        let imageKey: String?
        let bucket: Int?
    }

    private var maxPixelSize: Int? {
        guard let targetSize else { return nil }
        let longestSide = max(targetSize.width, targetSize.height)
        guard longestSide > 0 else { return nil }
        return Int((longestSide * displayScale).rounded(.up))
    }

    private var loadKey: LoadKey {
        LoadKey(imageKey: bag.imageKey, bucket: BagImageLoader.pixelSizeBucket(for: maxPixelSize))
    }

    var body: some View {
        filled
            .animation(.easeOut(duration: 0.2), value: image)
            .accessibilityElement()
            .accessibilityLabel(
                image == nil ? Text("No Photo") : Text("Photo of \(bag.title(coffeeName: store.coffeeNameEnabled))")
            )
            .accessibilityAddTraits(.isImage)
            .task(id: loadKey) { await load() }
    }

    private var filled: some View {
        // Every photo gets the same tile and shows whole, so label art isn't cropped and cut-out bags don't float.
        Rectangle()
            .fill(Color(.tertiarySystemFill))
            .overlay {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        // Product shots are mostly white, so they're dimmed in the dark, as on the website.
                        .colorMultiply(colorScheme == .dark ? Color(white: 0.88) : .white)
                        .transition(.opacity)
                } else {
                    placeholder
                }
            }
            .clipShape(.rect(cornerRadius: cornerRadius))
    }

    /// The roaster's initial on a quiet tile, so photo-less rows still tell bags apart.
    private var placeholder: some View {
        ZStack {
            if let initial = (bag.roaster?.name ?? bag.title(coffeeName: store.coffeeNameEnabled)).first {
                Text(String(initial).uppercased())
                    .brandFont(.title3, weight: .semibold)
                    .foregroundStyle(Color.inkMuted)
            }
        }
    }

    private func load() async {
        guard let key = bag.imageKey else {
            image = nil
            return
        }
        let maxPixelSize = self.maxPixelSize
        if let cached = await BagImageLoader.shared.cached(key, maxPixelSize: maxPixelSize) {
            image = cached
        }
        image =
            await BagImageLoader.shared.image(
                for: bag.id,
                key: key,
                client: session.client,
                maxPixelSize: maxPixelSize
            ) ?? image
    }
}
