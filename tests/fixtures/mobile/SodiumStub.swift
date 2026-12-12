// A stand-in for the Sodium pod, as far as the extensions call it, so their sources can be type-checked without CocoaPods. Never built into the app.
public struct Sodium {
  public init() {}
  public let aead = Aead()
  public let utils = Utils()

  public struct Aead {
    public let xchacha20poly1305ietf = XChaCha()
  }

  public struct XChaCha {
    public func decrypt(authenticatedCipherText: [UInt8], secretKey: [UInt8], nonce: [UInt8], additionalData: [UInt8]?) -> [UInt8]? { nil }
  }

  public struct Utils {
    public func hex2bin(_ hex: String, ignore: String? = nil) -> [UInt8]? { nil }
  }
}
