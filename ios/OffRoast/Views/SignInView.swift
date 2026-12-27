import SwiftUI

struct SignInView: View {
    @Environment(SessionStore.self) private var session
    @State private var email = ""
    @State private var code = ""
    @State private var request: String?
    @State private var devToken = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if request == nil {
                        TextField("Email", text: $email)
                            .textContentType(.emailAddress)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button("Email me a code") { run { request = try await session.requestCode(email: email) } }
                            .disabled(email.isEmpty || busy)
                    } else {
                        TextField("Code", text: $code)
                            .textContentType(.oneTimeCode)
                            .keyboardType(.numberPad)
                        Button("Sign in") { run { try await session.verify(request: request!, code: code) } }
                            .disabled(code.isEmpty || busy)
                        Button("Use a different email", role: .cancel) { request = nil; code = "" }
                    }
                } footer: {
                    if let error { Text(error).foregroundStyle(.red) }
                }

                #if DEBUG
                Section {
                    LabeledContent("Server", value: APIClient.configuredBaseURL.absoluteString)
                    SecureField("Dev token", text: $devToken)
                    Button("Use token") { session.signIn(token: devToken.trimmingCharacters(in: .whitespacesAndNewlines)) }
                        .disabled(devToken.isEmpty)
                } header: {
                    Text("Development")
                }
                #endif
            }
            .navigationTitle("Off Roast")
        }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await work() } catch { self.error = error.localizedDescription }
        }
    }
}
