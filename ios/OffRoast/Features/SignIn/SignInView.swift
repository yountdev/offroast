import SwiftUI

struct SignInView: View {
    @Environment(SessionStore.self) private var session

    private enum Step: Equatable {
        case email
        case code(request: String)
    }

    private enum Field { case email, code }

    /// Sign-in codes are 8 characters from the server's alphabet.
    private static let codeLength = 8

    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var step = Step.email
    @State private var email = ""
    @State private var code = ""
    @State private var isWorking = false
    @State private var error: String?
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
                }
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
                    case .email:
                        Text("Track every bag and how long it has rested. We’ll email you a code to sign in.")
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

    @ViewBuilder private var emailStep: some View {
        TextField("Email", text: $email)
            .textContentType(.emailAddress)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.continue)
            .focused($focus, equals: .email)
            .onSubmit(sendCode)
            .modifier(FieldStyle())
        errorMessage
        PrimaryButton(title: "Email Me a Code", isWorking: isWorking, action: sendCode)
            .disabled(!email.contains("@") || isWorking)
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
        PrimaryButton(title: "Sign In", isWorking: isWorking) { verify(request) }
            .disabled(code.count < Self.codeLength || isWorking)
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 20))
        layout {
            Button(action: sendCode) {
                Text("Resend Code").frame(minHeight: 44).contentShape(.rect)
            }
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
                    session.signIn(token: devToken.trimmingCharacters(in: .whitespacesAndNewlines))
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
        guard address.contains("@") else { return }
        email = address
        run { () async throws(APIError) in
            step = .code(request: try await session.requestCode(for: address))
            code = ""
            focus = .code
        }
    }

    private func verify(_ request: String) {
        guard code.count == Self.codeLength else { return }
        run { () async throws(APIError) in try await session.verify(request: request, code: code) }
    }

    private func run(_ work: @escaping () async throws(APIError) -> Void) {
        isWorking = true
        error = nil
        Task {
            defer { isWorking = false }
            do throws(APIError) {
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
