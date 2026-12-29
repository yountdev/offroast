import SwiftUI

/// The title of an empty or failed screen, in the chosen font. The system's own stays in SF.
struct EmptyTitle: View {
    let title: LocalizedStringKey
    let systemImage: String

    init(_ title: LocalizedStringKey, systemImage: String) {
        self.title = title
        self.systemImage = systemImage
    }

    var body: some View {
        Label {
            Text(title).brandFont(.title2, weight: .bold)
        } icon: {
            Image(systemName: systemImage)
        }
    }
}

/// A search with no results, worded like the system's.
struct EmptySearch: View {
    let query: String

    var body: some View {
        ContentUnavailableView {
            EmptyTitle("No Results for “\(query)”", systemImage: "magnifyingglass")
        } description: {
            Text("Check the spelling or try a new search.")
                .brandFont(.subheadline)
                .foregroundStyle(Color.inkMuted)
        }
    }
}
