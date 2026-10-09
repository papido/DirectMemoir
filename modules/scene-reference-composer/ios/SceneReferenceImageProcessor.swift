import Foundation
import Vision
import CoreML
import CoreImage
import ImageIO

@available(iOS 17.0, *)
final class SceneReferenceImageProcessor {
  private let context = CIContext(options: [.cacheIntermediates: false])
  private let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!

  static func capabilities() -> [String: Any] {
    do {
      let devices = try VNGeneratePersonInstanceMaskRequest().supportedComputeStageDevices
      let supported = devices.values.contains { !$0.isEmpty }
      let neuralEngine = devices.values.contains { stageDevices in
        stageDevices.contains { if case .neuralEngine = $0 { return true }; return false }
      }
      return ["supported": supported, "neuralEngineAvailable": neuralEngine,
              "reason": supported ? "" : "Picture blending is unavailable on this device."]
    } catch {
      return ["supported": false, "neuralEngineAvailable": false,
              "reason": "Picture blending is unavailable on this device."]
    }
  }

  func extractPeople(personUri: String) throws -> [[String: Any]] {
    let source = try readImage(personUri)
    let handler = VNImageRequestHandler(cgImage: source, options: [:])
    let request = VNGeneratePersonInstanceMaskRequest()
    // Configure only devices supported for each stage. Other stages retain
    // Vision's default selection; compositing is handled separately by Core Image.
    for (stage, devices) in try request.supportedComputeStageDevices {
      if let device = devices.first(where: { if case .neuralEngine = $0 { return true }; return false }) {
        request.setComputeDevice(device, for: stage)
      }
    }
    try handler.perform([request])
    guard let observation = request.results?.first else { return [] }
    var people: [[String: Any]] = []
    var writtenURLs: [URL] = []
    do {
      for instance in observation.allInstances {
        let pixels = try observation.generateMaskedImage(
          ofInstances: IndexSet(integer: instance),
          from: handler,
          croppedToInstancesExtent: true
        )
        let image = CIImage(cvPixelBuffer: pixels)
        let url = try outputURL(extension: "png")
        try context.writePNGRepresentation(of: image, to: url, format: .RGBA8,
                                           colorSpace: colorSpace, options: [:])
        writtenURLs.append(url)
        people.append(["id": instance, "uri": url.absoluteString,
                       "width": Int(image.extent.width), "height": Int(image.extent.height)])
      }
      return people
    } catch {
      for url in writtenURLs { try? FileManager.default.removeItem(at: url) }
      throw error
    }
  }

  func compose(cutoutUri: String, backgroundUri: String) throws -> [String: Any] {
    let background = CIImage(cgImage: try readImage(backgroundUri))
    let person = CIImage(cgImage: try readImage(cutoutUri))
    // Limit output memory use while preserving the generated intro's aspect ratio.
    let backgroundScale = 1280 / max(background.extent.width, background.extent.height)
    let width = floor(background.extent.width * backgroundScale)
    let height = floor(background.extent.height * backgroundScale)
    let canvas = CGRect(x: 0, y: 0, width: width, height: height)
    let resizedBackground = background.transformed(by: CGAffineTransform(scaleX: backgroundScale, y: backgroundScale))
    // Fit the entire visible cutout without stretching or inventing body parts.
    let personScale = min(width * 0.68 / person.extent.width, height * 0.82 / person.extent.height)
    let scaledPerson = person.transformed(by: CGAffineTransform(scaleX: personScale, y: personScale))
    let positionedPerson = scaledPerson.transformed(by: CGAffineTransform(
      translationX: (width - scaledPerson.extent.width) / 2 - scaledPerson.extent.minX,
      y: height * 0.03 - scaledPerson.extent.minY
    ))
    let combined = positionedPerson.composited(over: resizedBackground).cropped(to: canvas)
    let url = try outputURL(extension: "jpg")
    // The existing R2 reference uploader signs image/jpeg uploads.
    try context.writeJPEGRepresentation(of: combined, to: url, colorSpace: colorSpace,
                                       options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.92])
    return ["uri": url.absoluteString, "width": Int(width), "height": Int(height)]
  }

  private func readImage(_ uri: String) throws -> CGImage {
    guard let url = URL(string: uri), url.isFileURL,
          let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 2048,
            kCGImageSourceShouldCacheImmediately: true
          ] as CFDictionary) else {
      throw NSError(domain: "SceneReferenceComposer", code: 2,
                    userInfo: [NSLocalizedDescriptionKey: "The picture could not be opened. Choose another picture and try again."])
    }
    return image
  }

  private func outputURL(extension fileExtension: String) throws -> URL {
    let cache = try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask,
                                          appropriateFor: nil, create: true)
    let directory = cache.appendingPathComponent("scene-reference-composer", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory.appendingPathComponent(UUID().uuidString).appendingPathExtension(fileExtension)
  }
}
