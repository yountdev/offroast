import SwiftUI

/// A bag's photo, or a quiet placeholder when it has none.
struct BagPhoto: View {
    @Environment(SessionStore.self) private var session
    let bag: Bag
    var cornerRadius: CGFloat = 12

    @State private var image: UIImage?

    var body: some View {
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
            .animation(.easeOut(duration: 0.2), value: image)
            .accessibilityElement()
            .accessibilityLabel(image == nil ? Text("No Photo") : Text("Photo of \(bag.title)"))
            .accessibilityAddTraits(.isImage)
            .task(id: bag.imageKey) { await load() }
    }

    private var placeholder: some View {
        ZStack {
            Rectangle().fill(.fill.tertiary)
            Image(systemName: "bag")
                .brandFont(.title3)
                .foregroundStyle(.tertiary)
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
