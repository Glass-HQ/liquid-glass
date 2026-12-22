import UIKit

/// Plays a script of real touches, as the system would deliver them:
/// "down 80 120; wait 300; move 200 120 250; up; wait 400". Times are milliseconds.
@MainActor
final class Finger {
  private let window: UIWindow
  private var at = CGPoint.zero

  init(_ window: UIWindow) { self.window = window }

  func play(_ script: String) async {
    for step in script.split(separator: ";") {
      let words = step.split(separator: " ").map(String.init)
      guard let verb = words.first else { continue }
      let n = words.dropFirst().compactMap(Double.init)
      switch verb {
      case "down": at = CGPoint(x: n[0], y: n[1]); send(.down)
      case "move": await move(to: CGPoint(x: n[0], y: n[1]), over: n.count > 2 ? n[2] : 0)
      case "up": send(.up)
      case "wait": try? await Task.sleep(for: .milliseconds(n[0]))
      default: fatalError("Unknown touch step: \(verb)")
      }
    }
  }

  private func move(to end: CGPoint, over ms: Double) async {
    let start = at
    let began = CACurrentMediaTime()
    while true {
      let t = ms == 0 ? 1 : min(1, (CACurrentMediaTime() - began) * 1000 / ms)
      at = CGPoint(x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t)
      send(.move)
      if t == 1 { return }
      try? await Task.sleep(for: .milliseconds(8))
    }
  }

  private enum Phase { case down, move, up }

  private func send(_ phase: Phase) {
    let touching = phase != .up
    // Range and touch change on the way down and up; position changes in between.
    let mask: UInt32 = phase == .move ? 1 << 2 : 1 << 0 | 1 << 1
    let time = mach_absolute_time()
    let hand = HID.hand(nil, time, 3, 0, 0, mask, 0, 0, 0, 0, 0, 0, false, touching, 0).takeRetainedValue()
    HID.setInteger(hand, 0xb0019, 1)
    let finger = HID.finger(nil, time, 1, 2, mask, at.x, at.y, 0, 0, 0, touching, touching, 0).takeRetainedValue()
    HID.append(hand, finger, 0)
    HID.setSender(hand, 0x0000_0001_2345_6789)
    let context = (window.value(forKey: "_contextId") as! NSNumber).uint32Value
    HID.address(hand, context, false, false, nil, 0, 0)
    UIApplication.shared.perform(NSSelectorFromString("_enqueueHIDEvent:"), with: hand)
  }
}

/// The private calls that make a touch.
private enum HID {
  typealias Event = AnyObject
  typealias Hand = @convention(c) (CFAllocator?, UInt64, UInt32, UInt32, UInt32, UInt32, UInt32, Double, Double, Double, Double, Double, Bool, Bool, UInt32) -> Unmanaged<AnyObject>
  typealias Tip = @convention(c) (CFAllocator?, UInt64, UInt32, UInt32, UInt32, Double, Double, Double, Double, Double, Bool, Bool, UInt32) -> Unmanaged<AnyObject>
  static let hand: Hand = symbol("IOHIDEventCreateDigitizerEvent")
  static let finger: Tip = symbol("IOHIDEventCreateDigitizerFingerEvent")
  static let append: @convention(c) (Event, Event, UInt32) -> Void = symbol("IOHIDEventAppendEvent")
  static let setInteger: @convention(c) (Event, UInt32, Int) -> Void = symbol("IOHIDEventSetIntegerValue")
  static let setSender: @convention(c) (Event, UInt64) -> Void = symbol("IOHIDEventSetSenderID")
  static let address: @convention(c) (Event, UInt32, Bool, Bool, CFString?, Double, Float) -> Void = symbol("BKSHIDEventSetDigitizerInfo")

  private static func symbol<T>(_ name: String) -> T {
    guard let found = dlsym(UnsafeMutableRawPointer(bitPattern: -2), name) else { fatalError("No \(name) in this iOS") }
    return unsafeBitCast(found, to: T.self)
  }
}
