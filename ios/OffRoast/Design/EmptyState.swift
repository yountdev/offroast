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

/// A failed load with a retry button and optional secondary actions.
struct LoadErrorView<ExtraActions: View>: View {
    let title: LocalizedStringKey
    let message: Text
    let retry: () async -> Void
    @ViewBuilder let extraActions: () -> ExtraActions

    init(
        _ title: LocalizedStringKey,
        message: String,
        retry: @escaping () async -> Void,
        @ViewBuilder extraActions: @escaping () -> ExtraActions
    ) {
        self.title = title
        self.message = Text(verbatim: message)
        self.retry = retry
        self.extraActions = extraActions
    }

    init(
        _ title: LocalizedStringKey,
        description: LocalizedStringKey,
        retry: @escaping () async -> Void,
        @ViewBuilder extraActions: @escaping () -> ExtraActions
    ) {
        self.title = title
        self.message = Text(description)
        self.retry = retry
        self.extraActions = extraActions
    }

    var body: some View {
        ContentUnavailableView {
            EmptyTitle(title, systemImage: "wifi.exclamationmark")
        } description: {
            message
                .brandFont(.subheadline)
                .foregroundStyle(Color.inkMuted)
        } actions: {
            Button("Try Again") { Task { await retry() } }
            extraActions()
        }
    }
}

extension LoadErrorView where ExtraActions == EmptyView {
    init(_ title: LocalizedStringKey, message: String, retry: @escaping () async -> Void) {
        self.init(title, message: message, retry: retry) { EmptyView() }
    }

    init(_ title: LocalizedStringKey, description: LocalizedStringKey, retry: @escaping () async -> Void) {
        self.init(title, description: description, retry: retry) { EmptyView() }
    }
}
