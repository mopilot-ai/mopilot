// One computer's title key from the shared keychain, so the notification extension can tell whose push a sealed title is. Reads only title keys, through the same services SealedTitle reads.
import Foundation
import Security
import Sodium

enum WidgetKeys {
  static func keys(pair: String) -> [[UInt8]] {
    let service = (Bundle.main.object(forInfoDictionaryKey: "MPKeychainService") as? String) ?? "mopilot-push"
    let sodium = Sodium()
    return ["\(service):no-auth", service].compactMap { name -> [UInt8]? in
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: name,
        // expo-secure-store keeps the account as bytes
        kSecAttrAccount as String: Data("title-key.\(pair)".utf8),
        kSecReturnData as String: true,
        kSecMatchLimit as String: kSecMatchLimitOne,
      ]
      var result: CFTypeRef?
      guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data,
        let hex = String(data: data, encoding: .utf8), hex.count == 64
      else { return nil }
      return sodium.utils.hex2bin(hex)
    }
  }

  static func opens(pair: String, sealed: String, ref: String) -> Bool {
    SealedTitle.open(sealed, ref: ref, keys: keys(pair: pair)) != nil
  }
}
