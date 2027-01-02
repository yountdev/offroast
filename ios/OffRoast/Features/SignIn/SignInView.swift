import OSLog
import SwiftUI

/// Tracks sign-up option loading, preserving cached options on refresh failure.
nonisolated struct SignUpOptionsLoadState: Equatable, Sendable {
    private(set) var options: SignUpOptions?
    private(set) var error: String?

    var showsRetry: Bool { options == nil && error != nil }

    mutating func recordSuccess(_ latest: SignUpOptions) {
        options = latest
        error = nil
    }

    @discardableResult
    mutating func recordFailure(_ error: APIError) -> Bool {
        guard !error.isCancelled else { return false }
        self.error = error.localizedDescription
        return true
    }
}

struct SignInView: View {
    @Environment(SessionStore.self) private var session

    private enum Step: Equatable {
        case email
        case code(request: String)
    }

    private enum Field { case email, invite, code }

    /// Sign-in codes are 8 characters from the server's alphabet.
    private static let codeLength = 8

    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.scenePhase) private var scenePhase
    @State private var step = Step.email
    @State private var email = ""
    @State private var code = ""
    @State private var isWorking = false
    @State private var error: String?
    /// Holds the server's sign-up options once loaded, or the last load error when unavailable.
    @State private var optionsState = SignUpOptionsLoadState()
    @State private var isCreating = false
    @State private var invite = ""
    @State private var isShowingPrivacy = false
    @State private var spamToken: String?
    @State private var spamCheckFailed = false
    /// Each token works once, so a new check replaces the used one.
    @State private var spamCheckID = 0
    @FocusState private var focus: Field?
    #if DEBUG
    @State private var devToken = ""
    #endif

    var body: some View {
        ScrollView {
            VStack(spacing: typeSize.isAccessibilitySize ? 20 : 32) {
                header
                VStack(spacing: 12) {
                    switch step {
                    case .email: emailStep
                    case .code(let request): codeStep(request)
                    }
                    if isCreating { spamCheck }
                }
                if step == .email { modeSwitch }
                #if DEBUG
                development
                #endif
            }
            .padding(.horizontal, 24)
            .padding(.top, typeSize.isAccessibilitySize ? 8 : 48)
            .padding(.bottom, 24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .canvasBackground()
        .animation(.snappy, value: step)
        .onAppear { focus = .email }
        .task { await loadOptions() }
        // A pause can end, or the first try can fail offline.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await loadOptions() } }
        }
    }

    private var options: SignUpOptions? { optionsState.options }
    private var optionsError: String? { optionsState.error }

    /// Keeps the last answer when the server can't be reached.
    private func loadOptions() async {
        do throws(APIError) {
            optionsState.recordSuccess(try await session.signUpOptions())
        } catch {
            guard optionsState.recordFailure(error) else { return }
            Log.auth.error("Loading sign-up options failed: \(error)")
        }
    }

    private var header: some View {
        VStack(spacing: 16) {
            Image(.brandMark)
                .resizable()
                .frame(width: logoSize, height: logoSize)
                .accessibilityHidden(true)
            VStack(spacing: 6) {
                Text("Off Roast")
                    .brandFont(.largeTitle, weight: .bold)
                    .accessibilityAddTraits(.isHeader)
                Group {
                    switch step {
                    case .email where isCreating:
                        Text("Create an account. We’ll email you a code to finish, no password needed.")
                    case .email:
                        Text("Track every bag and how long it has rested. We’ll email you a code to sign in.")
                    case .code where isCreating && options?.mode == .invite:
                        Text("If your invite code is valid, a code is on its way to")
                        Text(verbatim: email)
                            .foregroundStyle(Color.primary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.5)
                    case .code:
                        Text("Enter the code we sent to")
                        // On its own line, so a long address shrinks instead of breaking in the middle.
                        Text(verbatim: email)
                            .foregroundStyle(Color.primary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.5)
                    }
                }
                .brandFont(.body)
                .foregroundStyle(Color.inkMuted)
                .multilineTextAlignment(.center)
            }
        }
    }

    private var logoSize: CGFloat { typeSize.isAccessibilitySize ? 56 : 88 }

    /// Right under the field it's about, so the keyboard never covers it.
    @ViewBuilder private var errorMessage: some View {
        if let error {
            Text(error)
                .brandFont(.footnote)
                .foregroundStyle(Color.danger)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
        }
    }

    private var isPaused: Bool { isCreating && options?.paused == true }

    @ViewBuilder private var emailStep: some View {
        if isPaused {
            pausedMessage
        } else {
            emailFields
        }
    }

    private var pausedMessage: some View {
        Group {
            if let date = options?.pausedUntil.flatMap({
                try? Date($0, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true))
            }) {
                Text("Sign-ups are paused. Try again after \(date, format: .dateTime.month().day().hour().minute()).")
            } else {
                Text("Sign-ups are paused for now. Try again later.")
            }
        }
        .brandFont(.body)
        .multilineTextAlignment(.center)
    }

    @ViewBuilder private var emailFields: some View {
        TextField("Email", text: $email)
            .textContentType(.emailAddress)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.continue)
            .focused($focus, equals: .email)
            .onSubmit(sendCode)
            .modifier(FieldStyle())
        if isCreating, options?.mode == .invite {
            TextField("Invite Code", text: $invite)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .submitLabel(.continue)
                .focused($focus, equals: .invite)
                .onSubmit(sendCode)
                .modifier(FieldStyle())
        }
        errorMessage
        if isCreating { terms }
        PrimaryButton(
            title: isCreating ? "Continue with Email" : "Email Me a Code", isWorking: isWorking, action: sendCode
        )
        .disabled(!canSend)
    }

    private var terms: some View {
        let site = APIClient.configuredBaseURL
        return Text(
            "By continuing, you agree to the [terms](\(site.appending(path: "terms").absoluteString)). Here’s how your [data is handled](\(site.appending(path: "privacy").absoluteString))."
        )
        .brandFont(.footnote)
        .foregroundStyle(Color.inkMuted)
        .multilineTextAlignment(.center)
        .environment(
            \.openURL,
            OpenURLAction { url in
                guard HelpPage(link: url, site: site) == .privacy else { return .systemAction }
                isShowingPrivacy = true
                return .handled
            }
        )
        .sheet(isPresented: $isShowingPrivacy) {
            NavigationStack {
                HelpPageView(page: .privacy)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button(role: .close) { isShowingPrivacy = false }
                        }
                    }
            }
        }
    }

    private var waitingForSpamCheck: Bool {
        isCreating && options?.siteKey != nil && spamToken == nil
    }

    private var canSend: Bool {
        guard email.contains("@"), !isWorking, !waitingForSpamCheck else { return false }
        return !(isCreating && options?.mode == .invite && invite.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    /// Stays up while the code is entered, so Resend has a token too.
    @ViewBuilder private var spamCheck: some View {
        if let siteKey = options?.siteKey, !isPaused {
            SpamCheck(siteKey: siteKey, baseURL: APIClient.configuredBaseURL) { token in
                spamToken = token
                spamCheckFailed = false
            } onFailure: {
                spamCheckFailed = true
            }
            .id(spamCheckID)
            if spamCheckFailed {
                Button("The spam check didn’t load. Try Again", action: restartSpamCheck)
                    .brandFont(.footnote)
                    .frame(minHeight: 44)
            }
        }
    }

    private func restartSpamCheck() {
        spamToken = nil
        spamCheckFailed = false
        spamCheckID += 1
    }

    @ViewBuilder private var modeSwitch: some View {
        if let options, isCreating || options.mode != .closed {
            Button {
                isCreating.toggle()
                error = nil
                restartSpamCheck()
                focus = .email
                Task { await loadOptions() }
            } label: {
                Text(isCreating ? "Already have an account? Sign In" : "New here? Create an Account")
                    .frame(minHeight: 44)
                    .contentShape(.rect)
            }
            .brandFont(.subheadline)
            .disabled(isWorking)
        } else if optionsState.showsRetry, let optionsError {
            VStack(spacing: 4) {
                Text(optionsError)
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
                    .multilineTextAlignment(.center)
                Button {
                    Task { await loadOptions() }
                } label: {
                    Text("Try Again")
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                }
                .brandFont(.subheadline)
                .disabled(isWorking)
            }
        }
    }

    @ViewBuilder private func codeStep(_ request: String) -> some View {
        TextField("Code", text: $code)
            .textContentType(.oneTimeCode)
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
            .brandFont(.title2, weight: .semibold)
            .monospaced()
            .multilineTextAlignment(.center)
            .submitLabel(.go)
            .focused($focus, equals: .code)
            .onSubmit { verify(request) }
            .onChange(of: code) { _, new in
                let cleaned = String(new.uppercased().filter { !$0.isWhitespace }.prefix(Self.codeLength))
                if cleaned != new { code = cleaned }
                if cleaned.count == Self.codeLength, !isWorking { verify(request) }
            }
            .modifier(FieldStyle())
            .accessibilityHint("8 characters")
        errorMessage
        PrimaryButton(title: isCreating ? "Create Account" : "Sign In", isWorking: isWorking) { verify(request) }
            .disabled(code.count < Self.codeLength || isWorking)
        let layout =
            typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 20))
        layout {
            Button(action: sendCode) {
                Text("Resend Code").frame(minHeight: 44).contentShape(.rect)
            }
            .disabled(waitingForSpamCheck)
            Button {
                step = .email
                code = ""
                error = nil
                focus = .email
            } label: {
                Text("Change Email").frame(minHeight: 44).contentShape(.rect)
            }
        }
        .brandFont(.subheadline)
        .disabled(isWorking)
    }

    #if DEBUG
    private var development: some View {
        DisclosureGroup("Development") {
            VStack(alignment: .leading, spacing: 12) {
                Text(APIClient.configuredBaseURL.absoluteString)
                    .brandFont(.footnote)
                    .foregroundStyle(Color.inkMuted)
                SecureField("Dev Token", text: $devToken)
                    .modifier(FieldStyle())
                Button("Use Token") {
                    do {
                        try session.signIn(token: devToken.trimmingCharacters(in: .whitespacesAndNewlines))
                    } catch {
                        let message = error.localizedDescription
                        self.error = message
                        AccessibilityNotification.Announcement(message).post()
                    }
                }
                .disabled(devToken.isEmpty)
            }
            .padding(.top, 8)
        }
        .brandFont(.subheadline)
        .tint(Color.inkMuted)
    }
    #endif

    private func sendCode() {
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard address.contains("@"), canSend else { return }
        email = address
        let inviteCode = invite.trimmingCharacters(in: .whitespaces)
        let signUp = isCreating ? SignUp(invite: inviteCode.isEmpty ? nil : inviteCode, spamToken: spamToken) : nil
        run {
            defer { if signUp != nil { restartSpamCheck() } }
            step = .code(request: try await session.requestCode(for: address, signUp: signUp))
            code = ""
            focus = .code
        }
    }

    private func verify(_ request: String) {
        guard code.count == Self.codeLength else { return }
        run { try await session.verify(request: request, code: code) }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        isWorking = true
        error = nil
        Task {
            defer { isWorking = false }
            do {
                try await work()
            } catch {
                let message = error.localizedDescription
                self.error = message
                AccessibilityNotification.Announcement(message).post()
            }
        }
    }
}

private struct FieldStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.horizontal, 16)
            .frame(minHeight: 52)
            .surfaceBackground(in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.hairline))
    }
}

private struct PrimaryButton: View {
    let title: LocalizedStringKey
    let isWorking: Bool
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Button(action: action) {
            ZStack {
                Text(title).opacity(isWorking ? 0 : 1)
                if isWorking { ProgressView() }
            }
            .brandFont(.headline)
            .frame(maxWidth: .infinity, minHeight: 52)
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.roundedRectangle(radius: 14))
        .accentFillTint()
        .foregroundStyle(isEnabled ? AnyShapeStyle(.onAccent) : AnyShapeStyle(Color.inkMuted))
    }
}

#Preview {
    SignInView()
        .environment(SessionStore())
}
