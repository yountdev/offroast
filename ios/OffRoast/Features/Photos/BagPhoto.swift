import SwiftUI

/// A bag's photo, or a quiet placeholder when it has none.
struct BagPhoto: View {
    @Environment(SessionStore.self) private var session
    let bag: Bag
    var cornerRadius: CGFloat = 12
    /// Shows the whole photo at its own shape, up to `maxHeight`, instead of filling a frame the caller sets.
    var fitsImage = false
    var maxHeight: CGFloat = 420

    @State private var image: UIImage?

    var body: some View {
        Group {
            if fitsImage { fitted } else { filled }
        }
        .animation(.easeOut(duration: 0.2), value: image)
        .accessibilityElement()
        .accessibilityLabel(image == nil ? Text("No Photo") : Text("Photo of \(bag.title)"))
        .accessibilityAddTraits(.isImage)
        .task(id: bag.imageKey) { await load() }
    }

    @ViewBuilder private var fitted: some View {
        if let image, image.size.width > 0, image.size.height > 0 {
            Image(uiImage: image)
                .resizable()
                .aspectRatio(image.size, contentMode: .fit)
                .frame(maxWidth: .infinity, maxHeight: maxHeight)
                .background(.fill.quaternary)
                .clipShape(.rect(cornerRadius: cornerRadius))
                .transition(.opacity)
        } else {
            placeholder
                .aspectRatio(4 / 3, contentMode: .fit)
                .clipShape(.rect(cornerRadius: cornerRadius))
        }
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
