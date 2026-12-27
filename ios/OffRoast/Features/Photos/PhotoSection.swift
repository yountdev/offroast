import PhotosUI
import SwiftUI

/// The photo at the top of a bag's page, with a menu to add, change or remove it.
struct PhotoSection: View {
    @Environment(SessionStore.self) private var session
    @Environment(BagStore.self) private var store
    let bag: Bag

    @State private var isPicking = false
    @State private var pickedItem: PhotosPickerItem?
    @State private var isShowingProductPhotos = false
    @State private var isShowingCamera = false
    @State private var isConfirmingRemoval = false
    @State private var isWorking = false
    @State private var error: String?

    private var hasPhoto: Bool { bag.imageKey != nil }

    var body: some View {
        Section {
            BagPhoto(bag: bag, cornerRadius: 0)
                .aspectRatio(4 / 3, contentMode: .fit)
                .overlay {
                    if isWorking {
                        ProgressView()
                            .controlSize(.large)
                            .padding()
                            .glassEffect(.regular, in: .circle)
                            .accessibilityLabel("Saving Photo")
                    }
                }
                .listRowInsets(EdgeInsets())

            Menu {
                if CameraPicker.isAvailable {
                    Button("Take Photo", systemImage: "camera") { isShowingCamera = true }
                }
                Button("Photo Library", systemImage: "photo.on.rectangle") { isPicking = true }
                if bag.productUrl != nil {
                    Button("Product Page", systemImage: "globe") { isShowingProductPhotos = true }
                }
                if hasPhoto {
                    Divider()
                    Button("Remove Photo", systemImage: "trash", role: .destructive) { isConfirmingRemoval = true }
                }
            } label: {
                Label(hasPhoto ? "Change Photo" : "Add Photo", systemImage: hasPhoto ? "photo" : "photo.badge.plus")
            }
            .disabled(isWorking)
            .accessibilityIdentifier("photo-menu")
            .photosPicker(isPresented: $isPicking, selection: $pickedItem, matching: .images, preferredItemEncoding: .compatible)
            .fullScreenCover(isPresented: $isShowingCamera) {
                CameraPicker { data in upload(data) }
                    .ignoresSafeArea()
            }
            .sheet(isPresented: $isShowingProductPhotos) {
                ProductPhotosView(bag: bag) { url in
                    await run { () async throws(APIError) in try await store.setPhoto(from: url, for: bag.id, using: session.client) }
                }
            }
            .confirmationDialog("Remove this photo?", isPresented: $isConfirmingRemoval, titleVisibility: .visible) {
                Button("Remove Photo", role: .destructive) {
                    Task { await run { () async throws(APIError) in try await store.removePhoto(for: bag.id, using: session.client) } }
                }
            }
        } footer: {
            if let error {
                Text(error).foregroundStyle(.red)
            }
        }
        .onChange(of: pickedItem) { _, item in
            guard let item else { return }
            pickedItem = nil
            upload(item)
        }
    }

    private func upload(_ item: PhotosPickerItem) {
        Task {
            guard let data = try? await item.loadTransferable(type: Data.self) else {
                show(String(localized: "That photo couldn't be read."))
                return
            }
            upload(data)
        }
    }

    private func upload(_ data: Data) {
        Task {
            let jpeg: Data
            do throws(PhotoPreparer.Failure) {
                jpeg = try await PhotoPreparer.jpeg(from: data)
            } catch {
                show(error == .tooLarge ? String(localized: "That photo is too large.") : String(localized: "That photo couldn't be read."))
                return
            }
            await run { () async throws(APIError) in try await store.setPhoto(jpeg, for: bag.id, using: session.client) }
        }
    }

    /// Runs a photo change, showing progress and any error. Returns whether it worked.
    @discardableResult
    private func run(_ work: () async throws(APIError) -> Void) async -> Bool {
        isWorking = true
        error = nil
        defer { isWorking = false }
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
