import SwiftUI

struct SignInView: View {
    @Environment(SessionStore.self) private var session

    private enum Step: Equatable {
        case email
        case code(request: String)
    }

    @State private var step = Step.email
    @State private var email = ""
    @State private var code = ""
    @State private var isWorking = false
    @State private var error: String?
    #if DEBUG
    @State private var devToken = ""
    #endif

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        switch step {
                        case .email:
                            TextField("Email", text: $email)
                                .textContentType(.emailAddress)
                                .keyboardType(.emailAddress)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .onSubmit(sendCode)
                            Button("Email Me a Code", action: sendCode)
                                .disabled(email.isEmpty || isWorking)
                        case .code(let request):
                            TextField("Code", text: $code)
                                .textContentType(.oneTimeCode)
                                .textInputAutocapitalization(.characters)
                                .autocorrectionDisabled()
                                .onSubmit { verify(request) }
                            Button("Sign In") { verify(request) }
                                .disabled(code.isEmpty || isWorking)
                            Button("Use a Different Email") {
                                step = .email
                                code = ""
                            }
                        }
                    } footer: {
                        if case .code = step {
                            Text("Check \(email) for a sign-in code.")
                        }
                        if let error {
                            Text(error).foregroundStyle(Color.danger)
                        }
                    }

                    #if DEBUG
                    Section("Development") {
                        LabeledContent("Server", value: APIClient.configuredBaseURL.absoluteString)
                        SecureField("Dev Token", text: $devToken)
                        Button("Use Token") {
                            session.signIn(token: devToken.trimmingCharacters(in: .whitespacesAndNewlines))
                        }
                        .disabled(devToken.isEmpty)
                    }
                    #endif
                }
                .warmRows()
            }
            .warmBackground()
            .navigationTitle("Off Roast")
        }
    }

    private func sendCode() {
        guard !email.isEmpty else { return }
        run { () async throws(APIError) in step = .code(request: try await session.requestCode(for: email)) }
    }

    private func verify(_ request: String) {
        guard !code.isEmpty else { return }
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

#Preview {
    SignInView()
        .environment(SessionStore())
}
