import OSLog
import PhotosUI
import SwiftUI

/// A photo chosen while adding a bag, held until the bag is saved.
struct StagedPhotoSection: View {
    @Binding var photo: Data?
    @Environment(\.displayScale) private var displayScale

    @State private var preview: UIImage?
    @State private var pickedItem: PhotosPickerItem?
    @State private var isPicking = false
    @State private var isShowingCamera = false
    @State private var isPreparing = false
    @State private var problem: String?

    var body: some View {
        Section {
            if photo != nil, let preview {
                HStack {
                    Image(uiImage: preview)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 60, height: 80)
                        .clipShape(.rect(cornerRadius: 8))
                        .accessibilityLabel("Chosen photo")
                    Spacer()
                    Button("Remove", role: .destructive) {
                        self.photo = nil
                        self.preview = nil
                    }
                    .buttonStyle(.borderless)
                }
            } else if isPreparing || photo != nil {
                ProgressView("Reading Photo…")
            } else {
                if CameraPicker.isAvailable {
                    Button("Take Photo", systemImage: "camera") { isShowingCamera = true }
                }
                Button("Choose from Library", systemImage: "photo.on.rectangle") { isPicking = true }
                    .accessibilityIdentifier("add-photo")
            }
        } header: {
            SectionTitle(title: "Photo")
        } footer: {
            if let problem {
                Text(problem).foregroundStyle(Color.danger)
            }
        }
        .task(id: photo) {
            guard let photo else {
                preview = nil
                return
            }
            let maxPixelSize = Int((80 * displayScale).rounded(.up))
            preview = await BagImageLoader.decode(photo, maxPixelSize: maxPixelSize)
        }
        .photosPicker(
            isPresented: $isPicking, selection: $pickedItem, matching: .images, preferredItemEncoding: .compatible
        )
        .fullScreenCover(isPresented: $isShowingCamera) {
            CameraPicker { image in
                prepare { () async throws(PhotoPreparer.Failure) -> Data in
                    try await PhotoPreparer.jpeg(from: image)
                }
            }
            .ignoresSafeArea()
        }
        .onChange(of: pickedItem) { _, item in
            guard let item else { return }
            pickedItem = nil
            prepare { () async throws(PhotoPreparer.Failure) -> Data in
                let data: Data?
                do {
                    data = try await item.loadTransferable(type: Data.self)
                } catch {
                    Log.photos.error("Loading staged photo failed: \(error.localizedDescription, privacy: .private)")
                    throw .unreadable
                }
                guard let data else { throw .unreadable }
                return try await PhotoPreparer.jpeg(from: data)
            }
        }
    }

    private func prepare(_ work: @escaping () async throws(PhotoPreparer.Failure) -> Data) {
        isPreparing = true
        problem = nil
        Task {
            defer { isPreparing = false }
            do throws(PhotoPreparer.Failure) {
                photo = try await work()
            } catch {
                problem =
                    error == .tooLarge
                    ? String(localized: "That photo is too large.") : String(localized: "That photo couldn't be read.")
            }
        }
    }
}
