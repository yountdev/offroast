import Foundation
import OSLog
import Security

nonisolated struct KeychainError: Error, LocalizedError, Equatable, Sendable {
    enum Operation: String, Equatable, Sendable {
        case read
        case write
        case delete
    }

    let operation: Operation
    let status: OSStatus

    var errorDescription: String? {
        switch operation {
        case .read:
            String(localized: "Couldn't read your sign-in from the Keychain.")
        case .write:
            String(localized: "Couldn't save your sign-in to the Keychain.")
        case .delete:
            String(localized: "Couldn't remove your sign-in from the Keychain.")
        }
    }
}

nonisolated enum Keychain {
    private static let service = "app.offroast.ios"

    static func read(_ account: String) throws(KeychainError) -> String? {
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: account,
            kSecReturnData: true,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else {
            Log.app.error("Keychain read failed: OSStatus \(status)")
            throw KeychainError(operation: .read, status: status)
        }
        guard let data = item as? Data else {
            Log.app.error("Keychain read returned unexpected data: OSStatus \(errSecDecode)")
            throw KeychainError(operation: .read, status: errSecDecode)
        }
        return String(decoding: data, as: UTF8.self)
    }

    static func write(_ value: String?, for account: String) throws(KeychainError) {
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: account,
        ]
        let deleteStatus = SecItemDelete(query as CFDictionary)
        guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
            Log.app.error("Keychain delete failed: OSStatus \(deleteStatus)")
            throw KeychainError(operation: .delete, status: deleteStatus)
        }
        guard let value else { return }
        var add = query
        add[kSecValueData] = Data(value.utf8)
        add[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let addStatus = SecItemAdd(add as CFDictionary, nil)
        guard addStatus == errSecSuccess else {
            Log.app.error("Keychain write failed: OSStatus \(addStatus)")
            throw KeychainError(operation: .write, status: addStatus)
        }
    }
}
