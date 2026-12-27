import SwiftUI

/// A bag's photo, or a quiet placeholder when it has none.
struct BagPhoto: View {
    @Environment(SessionStore.self) private var session
    let bag: Bag
    var cornerRadius: CGFloat = 12

    @State private var image: UIImage?

    var body: some View {
        filled
        .animation(.easeOut(duration: 0.2), value: image)
        .accessibilityElement()
        .accessibilityLabel(image == nil ? Text("No Photo") : Text("Photo of \(bag.title)"))
        .accessibilityAddTraits(.isImage)
        .task(id: bag.imageKey) { await load() }
    }

    private var filled: some View {
        Color.clear
            .overlay {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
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
            Rectangle().fill(Color.hairline.opacity(0.6))
            if let initial = (bag.roaster?.name ?? bag.title).first {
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
        if let cached = await BagImageLoader.shared.cached(key) {
            image = cached
        }
        image = await BagImageLoader.shared.image(for: bag.id, key: key, client: session.client) ?? image
    }
}
