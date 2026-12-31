import PhotosUI
import SwiftUI

/// The bag's photo as a small thumbnail that opens it full screen, where it can be changed or removed.
/// With no photo yet, it opens the menu to add one.
struct PhotoButton: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    let bag: Bag
    @Binding var error: String?
    @ScaledMetric(relativeTo: .headline) private var width = 72.0

    @State private var isPicking = false
    @State private var pickedItem: PhotosPickerItem?
    @State private var isShowingProductPhotos = false
    @State private var isShowingCamera = false
    @State private var isConfirmingRemoval = false
    @State private var isWorking = false
    @State private var isViewing = false
    /// A choice made in the full-screen viewer, run once the viewer has closed.
    @State private var pending: (() -> Void)?
    @Namespace private var zoom

    private var hasPhoto: Bool { bag.imageKey != nil }

    var body: some View {
        control
            .buttonStyle(.borderless)
            .disabled(isWorking)
            .accessibilityIdentifier("photo-menu")
            .fullScreenCover(
                isPresented: $isViewing,
                onDismiss: {
                    pending?()
                    pending = nil
                }
            ) {
                PhotoViewer(bag: bag) { actions }
                    .navigationTransition(.zoom(sourceID: bag.id, in: zoom))
            }
            .photosPicker(
                isPresented: $isPicking, selection: $pickedItem, matching: .images, preferredItemEncoding: .compatible
            )
            .fullScreenCover(isPresented: $isShowingCamera) {
                CameraPicker { data in upload(data) }
                    .ignoresSafeArea()
            }
            .sheet(isPresented: $isShowingProductPhotos) {
                ProductPhotosView(bag: bag) { url in
                    await run { () async throws(APIError) in
                        try await store.setPhoto(from: url, for: bag.id, using: session.client)
                    }
                }
            }
            .confirmationDialog("Remove this photo?", isPresented: $isConfirmingRemoval, titleVisibility: .visible) {
                Button("Remove Photo", role: .destructive) {
                    Task {
                        await run { () async throws(APIError) in
                            try await store.removePhoto(for: bag.id, using: session.client)
                        }
                    }
                }
            }
            .onChange(of: pickedItem) { _, item in
                guard let item else { return }
                pickedItem = nil
                upload(item)
            }
    }

    @ViewBuilder private var control: some View {
        if hasPhoto {
            Button {
                isViewing = true
            } label: {
                thumbnail
            }
            .matchedTransitionSource(id: bag.id, in: zoom)
            .accessibilityLabel("View Photo")
        } else {
            Menu {
                actions
            } label: {
                thumbnail
            }
            .accessibilityLabel("Add Photo")
        }
    }

    private var thumbnail: some View {
        Group {
            if hasPhoto {
                BagPhoto(bag: bag, cornerRadius: 8)
                    .accessibilityHidden(true)
            } else {
                RoundedRectangle(cornerRadius: 8)
                    .fill(Color.hairline.opacity(0.6))
                    .overlay { Image(systemName: "photo.badge.plus").foregroundStyle(.tint) }
            }
        }
        .frame(width: min(width, 120), height: min(width, 120) * 4 / 3)
        .overlay {
            if isWorking {
                ProgressView().accessibilityLabel("Saving Photo")
            }
        }
        .contentShape(.rect)
    }

    private var actions: some View {
        Group {
            if CameraPicker.isAvailable {
                Button("Take Photo", systemImage: "camera") { choose { isShowingCamera = true } }
            }
            Button("Photo Library", systemImage: "photo.on.rectangle") { choose { isPicking = true } }
            if bag.productUrl != nil {
                Button("Product Page", systemImage: "globe") { choose { isShowingProductPhotos = true } }
            }
            if hasPhoto {
                Divider()
                Button("Remove Photo", systemImage: "trash", role: .destructive) {
                    choose { isConfirmingRemoval = true }
                }
                .menuItemTint(destructive: true)
            }
        }
        .menuItemTint()
    }

    private func choose(_ action: @escaping () -> Void) {
        guard isViewing else { return action() }
        pending = action
        isViewing = false
    }

    private func upload(_ item: PhotosPickerItem) {
        upload { () async -> Data? in try? await item.loadTransferable(type: Data.self) }
    }

    private func upload(_ data: Data) {
        upload { () async -> Data? in data }
    }

    /// Shows progress from the moment a photo is picked, since reading and shrinking a large photo takes a moment.
    private func upload(_ source: @escaping () async -> Data?) {
        guard !isWorking else { return }
        isWorking = true
        error = nil
        Task {
            defer { isWorking = false }
            guard let data = await source() else {
                show(String(localized: "That photo couldn't be read."))
                return
            }
            let jpeg: Data
            do throws(PhotoPreparer.Failure) {
                jpeg = try await PhotoPreparer.jpeg(from: data)
            } catch {
                show(
                    error == .tooLarge
                        ? String(localized: "That photo is too large.")
                        : String(localized: "That photo couldn't be read."))
                return
            }
            await perform { () async throws(APIError) in
                try await store.setPhoto(jpeg, for: bag.id, using: session.client)
            }
        }
    }

    /// Runs a photo change, showing progress and any error. Returns whether it worked.
    @discardableResult
    private func run(_ work: () async throws(APIError) -> Void) async -> Bool {
        guard !isWorking else { return false }
        isWorking = true
        error = nil
        defer { isWorking = false }
        return await perform(work)
    }

    @discardableResult
    private func perform(_ work: () async throws(APIError) -> Void) async -> Bool {
        do throws(APIError) {
            try await work()
            return true
        } catch {
            show(error.localizedDescription)
            session.handle(error)
            return false
        }
    }

    private func show(_ message: String) {
        error = message
        AccessibilityNotification.Announcement(message).post()
    }
}
