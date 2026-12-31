import SwiftUI

/// Photos found on the bag's product page, to pick one as the bag's photo.
struct ProductPhotosView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    let bag: Bag
    let onChoose: (URL) async throws(APIError) -> Void

    @State private var urls: [URL]?
    @State private var selection: URL?
    @State private var error: String?
    @State private var saveError: String?
    @State private var isSaving = false

    private let columns = [GridItem(.adaptive(minimum: 104), spacing: 8)]

    var body: some View {
        NavigationStack {
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .canvasBackground()
                .navigationTitle("Product Photos")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(role: .close) { dismiss() }.tint(.primary)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Use Photo", role: .confirm) { choose() }
                            .confirmButtonStyle()
                            .disabled(selection == nil || isSaving)
                    }
                }
                .interactiveDismissDisabled(isSaving)
        }
        .task { await load() }
    }

    @ViewBuilder private var content: some View {
        if let urls, urls.isEmpty {
            ContentUnavailableView { EmptyTitle("No Photos Found", systemImage: "photo.on.rectangle.angled") } description: { Text("The product page didn't have any photos to use.").brandFont(.subheadline).foregroundStyle(Color.inkMuted) }
        } else if let urls {
            ScrollView {
                LazyVGrid(columns: columns, spacing: 8) {
                    ForEach(Array(urls.enumerated()), id: \.element) { index, url in
                        Button {
                            selection = url
                            saveError = nil
                        } label: {
                            CandidateTile(url: url, isSelected: selection == url)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Product photo \(index + 1) of \(urls.count)")
                        .accessibilityAddTraits(selection == url ? .isSelected : [])
                    }
                }
                .padding()
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                if let saveError {
                    SectionNote(error: saveError)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal)
                        .padding(.vertical, 10)
                        .background(Color.canvas)
                        .overlay(alignment: .bottom) { Divider() }
                }
            }
            .overlay {
                if isSaving { ProgressView().controlSize(.large) }
            }
        } else if let error {
            ContentUnavailableView {
                EmptyTitle("Couldn't Load Photos", systemImage: "wifi.exclamationmark")
            } description: {
                Text(error).foregroundStyle(Color.inkMuted)
                    .brandFont(.subheadline)
            } actions: {
                Button("Try Again") { Task { await load() } }
            }
        } else {
            ProgressView("Looking for Photos…")
        }
    }

    private func load() async {
        error = nil
        do throws(APIError) {
            urls = try await session.client.imageCandidates(for: bag.id)
        } catch {
            if error.isCancelled { return }
            self.error = error.localizedDescription
            session.handle(error)
        }
    }

    private func choose() {
        guard let selection else { return }
        isSaving = true
        saveError = nil
        Task {
            defer { isSaving = false }
            do throws(APIError) {
                try await onChoose(selection)
                dismiss()
            } catch {
                let message = error.localizedDescription
                saveError = message
                AccessibilityNotification.Announcement(message).post()
                session.handle(error)
            }
        }
    }
}

private struct CandidateTile: View {
    let url: URL
    let isSelected: Bool

    var body: some View {
        Color.clear
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case .success(let image): image.resizable().scaledToFill()
                    case .failure: Image(systemName: "photo").foregroundStyle(.secondary)
                    default: ProgressView()
                    }
                }
            }
            .background(.fill.tertiary)
            .clipShape(.rect(cornerRadius: 10))
            .overlay {
                RoundedRectangle(cornerRadius: 10)
                    .strokeBorder(isSelected ? AnyShapeStyle(.accentFill) : AnyShapeStyle(.clear), lineWidth: 3)
            }
            .overlay(alignment: .topTrailing) {
                if isSelected {
                    Image(systemName: "checkmark.circle.fill")
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(.onAccent, .accentFill)
                        .brandFont(.title3)
                        .padding(6)
                }
            }
            .contentShape(.rect)
    }
}
