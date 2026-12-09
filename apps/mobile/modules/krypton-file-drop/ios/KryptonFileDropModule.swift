import ExpoModulesCore
import ObjectiveC
import UIKit
import UniformTypeIdentifiers

// Android receives drops and keyboard images; on iOS the only route is the
// system Paste on the chat composer, which a plain UITextView ignores for
// images. Same events and the same byte/count limits as the Android module.
public class KryptonFileDropModule: Module {
  private struct Limits {
    var enabled = false
    var maxBytes: Int64 = 0
    var maxFiles = 0
  }

  private var limits = Limits()
  private static let composerNativeId = "krypton-composer-input"

  private var root: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("dropped")
  }

  public func definition() -> ModuleDefinition {
    Name("KryptonFileDrop")

    Events("onFilesDropped", "onDropStarted")

    Function("setDropTarget") { (enabled: Bool, maxBytes: Double, maxFiles: Int) in
      let valid = enabled && maxBytes.isFinite && maxBytes > 0
      self.limits = Limits(
        enabled: valid,
        maxBytes: valid ? Int64(min(maxBytes, Double(Int64.max / 2))) : 0,
        maxFiles: max(maxFiles, 0)
      )
    }

    AsyncFunction("release") { (uri: String) in
      guard let url = URL(string: uri), url.isFileURL else { return }
      let root = self.root.standardizedFileURL.path + "/"
      let target = url.standardizedFileURL
      guard target.path.hasPrefix(root) else { return }
      try? FileManager.default.removeItem(at: target)
      let parent = target.deletingLastPathComponent()
      if parent.path + "/" != root { try? FileManager.default.removeItem(at: parent) }
    }

    OnCreate {
      let dropped = self.root
      DispatchQueue.global(qos: .utility).async { try? FileManager.default.removeItem(at: dropped) }
      PasteSwizzle.install(nativeId: Self.composerNativeId) { [weak self] in
        self?.receivePasteboardImages() ?? false
      }
    }

    OnDestroy {
      self.limits = Limits()
    }
  }

  // True when the pasteboard images were taken; the swizzle then still runs the
  // original paste so text on the same pasteboard behaves as before.
  private func receivePasteboardImages() -> Bool {
    let bounds = limits
    guard bounds.enabled, bounds.maxFiles > 0 else { return false }
    let pasteboard = UIPasteboard.general
    var images: [(data: Data, type: UTType)] = []
    for index in pasteboard.items.indices {
      for key in pasteboard.items[index].keys {
        guard let type = UTType(key), type.conforms(to: .image),
          let data = pasteboard.data(forPasteboardType: key, inItemSet: IndexSet(integer: index))?.first
        else { continue }
        images.append((data, type))
        break
      }
    }
    if images.isEmpty { return false }
    sendEvent("onDropStarted", [:])
    let directory = root.appendingPathComponent(UUID().uuidString)
    DispatchQueue.global(qos: .userInitiated).async {
      var files: [[String: Any]] = []
      var skipped: [String] = []
      for (offset, image) in images.enumerated() {
        let ext = image.type.preferredFilenameExtension ?? "png"
        let name = "pasted-image-\(offset + 1).\(ext)"
        if offset >= bounds.maxFiles {
          if skipped.count < 6 { skipped.append(name) }
          continue
        }
        var file: [String: Any] = [
          "name": name, "mimeType": image.type.preferredMIMEType ?? "image/png", "size": Double(image.data.count),
        ]
        if Int64(image.data.count) <= bounds.maxBytes {
          do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let destination = directory.appendingPathComponent(UUID().uuidString)
            try image.data.write(to: destination)
            file["uri"] = destination.absoluteString
          } catch {
            continue
          }
        }
        files.append(file)
      }
      self.sendEvent("onFilesDropped", ["files": files, "skipped": skipped])
    }
    return true
  }
}

/// Teaches the composer's RCTUITextView to offer and accept Paste for images.
/// Does nothing when the React Native class or its methods are not found.
enum PasteSwizzle {
  private static var installed = false
  private static var onPaste: (() -> Bool)?
  private static var nativeId = ""

  static func install(nativeId: String, onPaste: @escaping () -> Bool) {
    DispatchQueue.main.async {
      Self.nativeId = nativeId
      Self.onPaste = onPaste
      guard !installed, let cls = NSClassFromString("RCTUITextView") else { return }
      installed = true
      swizzleCanPerform(cls)
      swizzlePaste(cls)
    }
  }

  // Fabric sets nativeID on the component view that wraps the text view.
  private static func isComposer(_ view: UIView) -> Bool {
    var current: UIView? = view
    while let candidate = current {
      if candidate.responds(to: NSSelectorFromString("nativeId")),
        let id = candidate.value(forKey: "nativeId") as? String {
        return id == nativeId
      }
      current = candidate.superview
    }
    return false
  }

  private static func swizzleCanPerform(_ cls: AnyClass) {
    let selector = #selector(UIResponder.canPerformAction(_:withSender:))
    guard let method = class_getInstanceMethod(cls, selector) else { return }
    typealias Original = @convention(c) (AnyObject, Selector, Selector, Any?) -> Bool
    let original = unsafeBitCast(method_getImplementation(method), to: Original.self)
    let block: @convention(block) (UIView, Selector, Any?) -> Bool = { view, action, sender in
      // hasImages only: reading the contents here would trigger the paste prompt.
      if action == #selector(UIResponder.paste(_:)), UIPasteboard.general.hasImages, isComposer(view) {
        return true
      }
      return original(view, selector, action, sender)
    }
    method_setImplementation(method, imp_implementationWithBlock(block))
  }

  private static func swizzlePaste(_ cls: AnyClass) {
    let selector = #selector(UIResponder.paste(_:))
    guard let method = class_getInstanceMethod(cls, selector) else { return }
    typealias Original = @convention(c) (AnyObject, Selector, Any?) -> Void
    let original = unsafeBitCast(method_getImplementation(method), to: Original.self)
    let block: @convention(block) (UIView, Any?) -> Void = { view, sender in
      if UIPasteboard.general.hasImages, isComposer(view), onPaste?() == true {
        // Image-only pasteboards have nothing left for the text view to insert.
        if UIPasteboard.general.hasStrings { original(view, selector, sender) }
        return
      }
      original(view, selector, sender)
    }
    method_setImplementation(method, imp_implementationWithBlock(block))
  }
}
