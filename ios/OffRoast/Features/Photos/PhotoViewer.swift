import SwiftUI

/// A bag's photo full screen, with pinch and double-tap zoom. Swiping down closes it.
struct PhotoViewer<Actions: View>: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    let bag: Bag
    @ViewBuilder let actions: Actions

    @State private var image: UIImage?

    var body: some View {
        NavigationStack {
            Group {
                if let image {
                    ZoomableImage(image: image)
                        .ignoresSafeArea()
                        .accessibilityLabel(Text("Photo of \(bag.title)"))
                        .accessibilityAddTraits(.isImage)
                } else {
                    ProgressView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(.black)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .close) { dismiss() }
                        .accessibilityIdentifier("photo-close")
                }
                ToolbarItem(placement: .primaryAction) {
                    Menu("Photo Options", systemImage: "ellipsis") { actions }
                        .accessibilityIdentifier("photo-actions")
                }
            }
        }
        .environment(\.colorScheme, .dark)
        .task(id: bag.imageKey) {
            guard let key = bag.imageKey else { return }
            image = await BagImageLoader.shared.image(for: bag.id, key: key, client: session.client)
        }
    }
}

private struct ZoomableImage: UIViewRepresentable {
    let image: UIImage

    func makeUIView(context: Context) -> ZoomingScrollView { ZoomingScrollView() }

    func updateUIView(_ view: ZoomingScrollView, context: Context) { view.imageView.image = image }
}

private final class ZoomingScrollView: UIScrollView, UIScrollViewDelegate {
    let imageView = UIImageView()

    init() {
        super.init(frame: .zero)
        delegate = self
        maximumZoomScale = 5
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        imageView.contentMode = .scaleAspectFit
        addSubview(imageView)
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(toggleZoom))
        doubleTap.numberOfTapsRequired = 2
        addGestureRecognizer(doubleTap)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard zoomScale == 1 else { return }
        imageView.frame = bounds
        contentSize = bounds.size
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

    @objc private func toggleZoom(_ tap: UITapGestureRecognizer) {
        guard zoomScale == 1 else { return setZoomScale(1, animated: true) }
        let point = tap.location(in: imageView)
        let size = CGSize(width: bounds.width / 2.5, height: bounds.height / 2.5)
        zoom(
            to: CGRect(origin: CGPoint(x: point.x - size.width / 2, y: point.y - size.height / 2), size: size),
            animated: true)
    }
}
