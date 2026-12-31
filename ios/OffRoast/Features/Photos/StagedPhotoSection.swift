import OSLog
import PhotosUI
import SwiftUI

/// A photo chosen while adding a bag, held until the bag is saved.
struct StagedPhotoSection: View {
    @Binding var photo: Data?

    @State private var pickedItem: PhotosPickerItem?
    @State private var isPicking = false
    @State private var isShowingCamera = false
    @State private var isPreparing = false
    @State private var problem: String?

    var body: some View {
        Section {
            if let photo, let image = UIImage(data: photo) {
                HStack {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 60, height: 80)
                        .clipShape(.rect(cornerRadius: 8))
                        .accessibilityLabel("Chosen photo")
                    Spacer()
                    Button("Remove", role: .destructive) { self.photo = nil }
                        .buttonStyle(.borderless)
                }
            } else if isPreparing {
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
        .photosPicker(isPresented: $isPicking, selection: $pickedItem, matching: .images, preferredItemEncoding: .compatible)
        .fullScreenCover(isPresented: $isShowingCamera) {
            CameraPicker { data in prepare { data } }
                .ignoresSafeArea()
        }
        .onChange(of: pickedItem) { _, item in
            guard let item else { return }
            pickedItem = nil
            prepare {
                do {
                    return try await item.loadTransferable(type: Data.self)
                } catch {
                    Log.photos.error("Loading staged photo failed: \(error.localizedDescription, privacy: .private)")
                    return nil
                }
            }
        }
    }

    private func prepare(_ source: @escaping () async -> Data?) {
        isPreparing = true
        problem = nil
        Task {
            defer { isPreparing = false }
            guard let data = await source() else {
                problem = String(localized: "That photo couldn't be read.")
                return
            }
            do throws(PhotoPreparer.Failure) {
                photo = try await PhotoPreparer.jpeg(from: data)
            } catch {
                problem = error == .tooLarge ? String(localized: "That photo is too large.") : String(localized: "That photo couldn't be read.")
            }
        }
    }
}
