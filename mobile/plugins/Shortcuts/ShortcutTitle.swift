// Opens a sealed title inside the app target for "What needs me", by the same rules as plugins/Shared/SealedTitle.swift but with CryptoKit: the app already links its own libsodium, so the Sodium pod the extensions use cannot be linked beside it. XChaCha20-Poly1305 is HChaCha20 over the first 16 nonce bytes, then CryptoKit's ChaCha20-Poly1305.
import CryptoKit
import Foundation
import Security

enum ShortcutTitle {
  static let aadPrefix = "mopilot-push-title-v1|"

  /// The HChaCha20 subkey (draft-irtf-cfrg-xchacha, section 2.2) of a 32-byte key and 16 input bytes.
  static func hchacha20(key: [UInt8], input: [UInt8]) -> [UInt8] {
    func word(_ bytes: [UInt8], _ at: Int) -> UInt32 {
      UInt32(bytes[at]) | UInt32(bytes[at + 1]) << 8 | UInt32(bytes[at + 2]) << 16 | UInt32(bytes[at + 3]) << 24
    }
    var s: [UInt32] = [0x6170_7865, 0x3320_646e, 0x7962_2d32, 0x6b20_6574]
    s += (0..<8).map { word(key, $0 * 4) }
    s += (0..<4).map { word(input, $0 * 4) }
    func rotate(_ v: UInt32, _ n: UInt32) -> UInt32 { v << n | v >> (32 - n) }
    func quarter(_ a: Int, _ b: Int, _ c: Int, _ d: Int) {
      s[a] &+= s[b]
      s[d] = rotate(s[d] ^ s[a], 16)
      s[c] &+= s[d]
      s[b] = rotate(s[b] ^ s[c], 12)
      s[a] &+= s[b]
      s[d] = rotate(s[d] ^ s[a], 8)
      s[c] &+= s[d]
      s[b] = rotate(s[b] ^ s[c], 7)
    }
    for _ in 0..<10 {
      quarter(0, 4, 8, 12)
      quarter(1, 5, 9, 13)
      quarter(2, 6, 10, 14)
      quarter(3, 7, 11, 15)
      quarter(0, 5, 10, 15)
      quarter(1, 6, 11, 12)
      quarter(2, 7, 8, 13)
      quarter(3, 4, 9, 14)
    }
    return [0, 1, 2, 3, 12, 13, 14, 15].flatMap { i in (0..<4).map { UInt8(truncatingIfNeeded: s[i] >> ($0 * 8)) } }
  }

  /// base64url(nonce24 || box), bound to the chat's opaque ref. Nil on any failure: the caller uses the fixed text.
  static func open(_ sealed: String, ref: String, keys: [[UInt8]]) -> String? {
    var std = sealed.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while std.count % 4 != 0 { std += "=" }
    guard let blob = Data(base64Encoded: std).map({ [UInt8]($0) }), blob.count > 40 else { return nil }
    for key in keys where key.count == 32 {
      let subkey = SymmetricKey(data: hchacha20(key: key, input: Array(blob[0..<16])))
      guard let nonce = try? ChaChaPoly.Nonce(data: [0, 0, 0, 0] + blob[16..<24]),
        let box = try? ChaChaPoly.SealedBox(nonce: nonce, ciphertext: blob[24..<(blob.count - 16)], tag: blob[(blob.count - 16)...]),
        let plain = try? ChaChaPoly.open(box, using: subkey, authenticating: Data((aadPrefix + ref).utf8)),
        plain.count <= 200, let text = String(bytes: plain, encoding: .utf8)
      else { continue }
      let cleaned = text.unicodeScalars.map { CharacterSet.controlCharacters.contains($0) ? " " : String($0) }.joined()
        .trimmingCharacters(in: .whitespaces)
      if !cleaned.isEmpty { return cleaned }
    }
    return nil
  }

  static func hex(_ text: String) -> [UInt8]? {
    let digits = Array(text)
    guard digits.count == 64 else { return nil }
    let bytes = stride(from: 0, to: 64, by: 2).compactMap { UInt8(String(digits[$0...($0 + 1)]), radix: 16) }
    return bytes.count == 32 ? bytes : nil
  }

  /// Every stored title key, from the services SealedTitle.titleKeys reads; only title keys.
  static func keys() -> [[UInt8]] {
    ["mopilot-push:no-auth", "mopilot-push"].flatMap { service -> [[UInt8]] in
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecReturnData as String: true,
        kSecReturnAttributes as String: true,
        kSecMatchLimit as String: kSecMatchLimitAll,
      ]
      var result: CFTypeRef?
      guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let items = result as? [[String: Any]] else { return [] }
      return items.compactMap { item in
        guard
          let account = (item[kSecAttrAccount as String] as? String)
            ?? (item[kSecAttrAccount as String] as? Data).flatMap({ String(data: $0, encoding: .utf8) }),
          account.hasPrefix("title-key."), let data = item[kSecValueData as String] as? Data,
          let text = String(data: data, encoding: .utf8)
        else { return nil }
        return hex(text)
      }
    }
  }
}
