import ObjectiveC
import UIKit

/// Writes the layer tree out, with every filter's inputs: where Apple's numbers come from.
func write(_ name: String, _ tree: [String: Any]) {
  let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
  let data = try! JSONSerialization.data(withJSONObject: writable(tree), options: [.prettyPrinted, .sortedKeys])
  try! data.write(to: folder.appendingPathComponent(name))
}

/// JSON has no infinity.
private func writable(_ any: Any) -> Any {
  if let object = any as? [String: Any] { return object.mapValues(writable) }
  if let list = any as? [Any] { return list.map(writable) }
  if let number = any as? NSNumber, !number.doubleValue.isFinite { return "\(number)" }
  return any
}

func describe(_ layer: CALayer) -> [String: Any] {
  let shown = layer.presentation() ?? layer
  let kind = NSStringFromClass(type(of: layer))
  var out: [String: Any] = ["class": kind, "frame": NSCoder.string(for: shown.frame), "bounds": NSCoder.string(for: shown.bounds)]
  if let view = layer.delegate { out["view"] = NSStringFromClass(type(of: view as AnyObject)) }
  if shown.opacity != 1 { out["opacity"] = shown.opacity }
  if layer.isHidden { out["hidden"] = true }
  if shown.cornerRadius != 0 { out["cornerRadius"] = shown.cornerRadius }
  if let color = shown.backgroundColor { out["background"] = value(color) }
  if shown.shadowOpacity != 0 { out["shadow"] = [shown.shadowOpacity, Float(shown.shadowRadius), Float(shown.shadowOffset.height)] }
  if !CATransform3DIsIdentity(shown.transform) { out["transform"] = "\(shown.affineTransform())" }
  if let filters = shown.filters as? [NSObject], !filters.isEmpty { out["filters"] = filters.map(describe) }
  if ["SDF", "Backdrop", "Portal", "Glass"].contains(where: kind.contains) {
    out["properties"] = properties(shown, until: CALayer.self)
    if shown.responds(to: NSSelectorFromString("effect")), let effect = shown.value(forKey: "effect") as? NSObject {
      out["effect"] = properties(effect, until: NSObject.self)
    }
  }
  if let mask = layer.mask { out["mask"] = describe(mask) }
  if let below = layer.sublayers, !below.isEmpty { out["layers"] = below.map(describe) }
  return out
}

/// The inputs QuartzCore's glass filters are known to take.
private let inputs = [
  "inputAberrationAmount", "inputAberrationAngle", "inputAberrationHeight", "inputAberrationOffset", "inputAmount", "inputOffset",
  "inputBleedAmount", "inputBleedBlurRadius", "inputBleedColorMatrixBlack", "inputBleedColorMatrixFillColor",
  "inputBleedColorMatrixSaturation", "inputBleedColorMatrixWhite", "inputBleedDarkenBlend", "inputBleedDistance0",
  "inputBleedDistance1", "inputBleedHeight", "inputBleedOpacity", "inputBlurDistance0", "inputBlurDistance1",
  "inputBlurDistance2", "inputBlurDistance3", "inputBlurFillBlurRadius", "inputBlurFillDarkenOpacity",
  "inputBlurFillLightenOpacity", "inputBlurFillNormalOpacity", "inputBlurOpacity0", "inputBlurOpacity1",
  "inputBlurOpacity2", "inputBlurOpacity3", "inputBlurRadius", "inputClamp", "inputClampPreserveHue",
  "inputFaceColorMatrixBlack", "inputFaceColorMatrixFillColor", "inputFaceColorMatrixMaxLuma",
  "inputFaceColorMatrixMaxLumaSDR", "inputFaceColorMatrixSaturation", "inputFaceColorMatrixWhite",
  "inputFaceOpacity", "inputInnerRefractionAmount", "inputInnerRefractionHeight", "inputKeyFillHighlightAmount",
  "inputKeyFillHighlightAngle", "inputKeyFillHighlightColorBias", "inputKeyFillHighlightEffectOffset",
  "inputKeyFillHighlightHeight", "inputKeyFillHighlightSpread", "inputKeyFillHighlightSpreadSDR", "inputMaxHeadroom",
  "inputOuterRefractionAmount", "inputRadius", "inputOuterRefractionHeight", "inputRefractionDistance0", "inputRefractionDistance1",
  "inputRefractionOpacity", "inputRingShadowBlurRadius", "inputRingShadowMask", "inputRingShadowOffset",
  "inputRingShadowOpacity", "inputRingShadowStrokeWidth", "inputSDRGradientDistance0", "inputSDRGradientDistance1",
  "inputSDRHoldingToneEnabled", "inputSDRHoldingToneWhite", "inputSDRShadowOpacity", "inputShadowAmount",
  "inputShadowBlurRadius", "inputShadowColorMatrixBlack", "inputShadowColorMatrixFillColor",
  "inputShadowColorMatrixSaturation", "inputShadowColorMatrixWhite", "inputShadowDistanceOffset",
  "inputShadowHeight", "inputShadowOffset", "inputShadowOpacity", "inputShadowRadius",
  "inputShadowVibrancyContribution", "inputTexture",
]

private func describe(_ filter: NSObject) -> [String: Any] {
  var out: [String: Any] = ["type": value(filter.value(forKey: "type"))]
  for key in inputs { if let found = filter.value(forKey: key) { out[key] = value(found) } }
  if let matrix = filter.value(forKey: "inputColorMatrix") as? NSValue {
    var numbers = [Float](repeating: 0, count: 20)
    numbers.withUnsafeMutableBytes { matrix.getValue($0.baseAddress!, size: 80) }
    out["inputColorMatrix"] = numbers.map { "\($0)" }.joined(separator: " ")
  }
  return out
}

private func properties(_ object: NSObject, until stop: AnyClass) -> [String: Any] {
  let circular: Set = ["delegate", "superlayer", "layoutManager", "presentationLayer", "modelLayer", "context", "visibleRect"]
  var out: [String: Any] = [:]
  var kind: AnyClass? = type(of: object)
  while let current = kind, current != stop, current != NSObject.self {
    var count: UInt32 = 0
    if let list = class_copyPropertyList(current, &count) {
      for index in 0..<Int(count) {
        let name = String(cString: property_getName(list[index]))
        if !circular.contains(name), object.responds(to: NSSelectorFromString(name)) { out[name] = value(object.value(forKey: name)) }
      }
      free(list)
    }
    kind = class_getSuperclass(current)
  }
  return out
}

private func value(_ any: Any?) -> Any {
  guard let any else { return NSNull() }
  if let number = any as? NSNumber { return number }
  if let text = any as? String { return text }
  if let list = any as? [Any] { return list.map { value($0) } }
  if CFGetTypeID(any as CFTypeRef) == CGColor.typeID { return ((any as! CGColor).components ?? []).map { Double($0) } }
  return "\(any)"
}
