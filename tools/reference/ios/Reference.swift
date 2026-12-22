import UIKit

/// Apple's own glass, laid out as `scenes.json` says, for our renderer to be held against.
/// Everything is chosen by environment variables; see ../README.md.
let environment = ProcessInfo.processInfo.environment
func option(_ key: String, _ fallback: String) -> String { environment[key] ?? fallback }
let dark = option("STYLE", "light") == "dark"
let clear = option("MATERIAL", "regular") == "clear"

/// What is behind the glass.
func backdrop(_ size: CGSize) -> UIImage {
  let name = option("BG", "day")
  if let photo = Bundle.main.path(forResource: name, ofType: "png") { return UIImage(contentsOfFile: photo)! }
  return UIGraphicsImageRenderer(size: size).image { renderer in
    let context = renderer.cgContext
    switch name {
    case "white", "black", "gray":
      UIColor(white: name == "white" ? 1 : name == "black" ? 0 : 0.5, alpha: 1).setFill()
      context.fill(CGRect(origin: .zero, size: size))
    case "grid":
      // Lines every 4 points, a colour every 20: how far something was bent can be read off.
      UIColor.white.setFill()
      context.fill(CGRect(origin: .zero, size: size))
      for i in stride(from: 0, to: max(size.width, size.height), by: 4) {
        let major = Int(i) % 20 == 0
        (major ? UIColor(hue: (i / 20).truncatingRemainder(dividingBy: 6) / 6, saturation: 1, brightness: 0.85, alpha: 1) : UIColor(white: 0.8, alpha: 1)).setFill()
        context.fill(CGRect(x: i, y: 0, width: major ? 1.34 : 0.67, height: size.height))
        context.fill(CGRect(x: 0, y: i, width: size.width, height: major ? 1.34 : 0.67))
      }
    case "pattern":
      for y in 0...Int(size.height / 20) {
        for x in 0...Int(size.width / 20) {
          let hue = CGFloat((x * 7 + y * 13) % 20) / 20
          ((x + y) % 2 == 0 ? UIColor(hue: hue, saturation: 0.75, brightness: 0.9, alpha: 1) : .white).setFill()
          context.fill(CGRect(x: x * 20, y: y * 20, width: 20, height: 20))
        }
      }
    default: fatalError("No backdrop called \(name)")
    }
  }
}

final class Page: UIViewController {
  override var prefersStatusBarHidden: Bool { true }
  override var prefersHomeIndicatorAutoHidden: Bool { true }

  override func viewDidLoad() {
    let back = UIImageView(image: backdrop(view.bounds.size))
    back.frame = view.bounds
    view.addSubview(back)
    switch option("SCENE", "glass") {
    case "glass": glass()
    case "controls": controls()
    case "bar", "toolbar": break
    case let scene: fatalError("No scene called \(scene)")
    }
  }

  /// Still pieces of glass: "x,y,width,height,radius;…".
  private func glass() {
    let tints = environment["TINT"]?.split(separator: ",").map { Int($0, radix: 16)! } ?? []
    for (index, piece) in option("GLASS", "20,80,48,48,24;90,80,200,48,24;20,150,360,64,32;20,240,300,160,30;20,430,360,280,34").split(separator: ";").enumerated() {
      let n = piece.split(separator: ",").map { CGFloat(Double($0)!) }
      let effect = UIGlassEffect(style: clear ? .clear : .regular)
      effect.isInteractive = option("INTERACTIVE", "0") == "1"
      if !tints.isEmpty {
        let hex = tints[index % tints.count]
        effect.tintColor = UIColor(red: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
      }
      let surface = UIVisualEffectView(effect: effect)
      surface.frame = CGRect(x: n[0], y: n[1], width: n[2], height: n[3])
      surface.cornerConfiguration = n[4] * 2 >= n[3] ? .capsule() : .corners(radius: .fixed(n[4]))
      view.addSubview(surface)
    }
  }

  /// One of each control, at the places `scenes.json` names.
  private func controls() {
    let on = UISwitch(), off = UISwitch()
    on.isOn = true
    on.frame.origin = CGPoint(x: 40, y: 100)
    off.frame.origin = CGPoint(x: 160, y: 100)
    let slider = UISlider(frame: CGRect(x: 40, y: 160, width: 300, height: 34))
    slider.value = 0.4
    let stepped = UISlider(frame: CGRect(x: 40, y: 210, width: 300, height: 34))
    stepped.trackConfiguration = .init(allowsTickValuesOnly: true, numberOfTicks: 5)
    stepped.value = 0.5
    stepped.addAction(UIAction { action in print("stepped", (action.sender as! UISlider).value) }, for: .valueChanged)
    let segments = UISegmentedControl(items: ["Day", "Week", "Month"])
    segments.selectedSegmentIndex = 1
    segments.frame = CGRect(x: 40, y: 270, width: 300, height: 32)
    var look = clear ? UIButton.Configuration.clearGlass() : .glass()
    look.title = "Menu"
    let button = UIButton(configuration: look)
    button.frame = CGRect(x: 40, y: 330, width: 110, height: 48)
    button.menu = UIMenu(children: [
      UIAction(title: "Copy", image: UIImage(systemName: "doc.on.doc")) { _ in },
      UIAction(title: "Share", image: UIImage(systemName: "square.and.arrow.up")) { _ in },
      UIMenu(title: "Sort By", image: UIImage(systemName: "arrow.up.arrow.down"), children: [
        UIAction(title: "Name", state: .on) { _ in }, UIAction(title: "Date Added") { _ in },
      ]),
      UIAction(title: "Delete", image: UIImage(systemName: "trash"), attributes: .destructive) { _ in },
    ])
    button.showsMenuAsPrimaryAction = true
    look.title = nil
    look.image = UIImage(systemName: "star.fill")
    let round = UIButton(configuration: look)
    round.frame = CGRect(x: 170, y: 330, width: 48, height: 48)
    for control in [on, off, slider, stepped, segments, button, round] { view.addSubview(control) }
  }
}

/// A page that searches, as an app with a search tab has.
final class Searching: UIViewController {
  override func viewDidLoad() {
    view.backgroundColor = .systemBackground
    navigationItem.title = "Search"
    navigationItem.searchController = UISearchController()
  }
}

final class Scene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo: UISceneSession, options: UIScene.ConnectionOptions) {
    let window = UIWindow(windowScene: scene as! UIWindowScene)
    window.overrideUserInterfaceStyle = dark ? .dark : .light
    let web = option("SCENE", "glass") == "web" ? Web() : nil
    switch option("SCENE", "glass") {
    case "web": window.rootViewController = web
    case "controls": window.rootViewController = tabs()
    case "bar": window.rootViewController = bar()
    case "toolbar": window.rootViewController = toolbar()
    default: window.rootViewController = Page()
    }
    window.makeKeyAndVisible()
    self.window = window
    Task {
      try! await Task.sleep(for: .seconds(1))
      await web?.settle()
      write("layers.json", describe(window.layer))
      mark("ready")
      if let script = environment["TOUCH"] {
        await Finger(window).play(script)
        write("touched.json", describe(window.layer))
      }
      if let web { try! await web.run("RESULT").write(toFile: NSHomeDirectory() + "/Documents/result", atomically: true, encoding: .utf8) }
      mark("done")
    }
  }

  /// Segments that float over content, in a navigation bar.
  private func bar() -> UINavigationController {
    let page = Page()
    let segments = UISegmentedControl(items: ["Day", "Week", "Month"])
    segments.selectedSegmentIndex = 1
    page.navigationItem.titleView = segments
    return UINavigationController(rootViewController: page)
  }

  /// Buttons on one piece of glass, "star,ellipsis,heart", and one on its own. A menu opens from each ellipsis.
  private func toolbar() -> UINavigationController {
    func item(_ icon: String) -> UIBarButtonItem {
      let menu = icon == "ellipsis"
      let actions = [("Copy", "doc.on.doc"), ("Share", "square.and.arrow.up")].map { title, icon in
        UIAction(title: title, image: UIImage(systemName: icon)) { _ in }
      }
      return UIBarButtonItem(title: nil, image: UIImage(systemName: icon), primaryAction: menu ? nil : UIAction { _ in }, menu: menu ? UIMenu(children: actions) : nil)
    }
    let page = Page()
    page.navigationItem.leftBarButtonItems = option("ITEMS", "star,ellipsis,heart").split(separator: ",").map { item(String($0)) }
    page.navigationItem.rightBarButtonItem = item("ellipsis")
    return UINavigationController(rootViewController: page)
  }

  private func tabs() -> UITabBarController {
    let all = [("Home", "house.fill"), ("Library", "books.vertical.fill"), ("Profile", "person.fill"), ("Browse", "square.grid.2x2.fill"), ("Radio", "radio.fill")]
    let names = all.prefix(Int(option("TABS", "3"))!)
    var tabs: [UITab] = names.map { name, icon in
      UITab(title: name, image: UIImage(systemName: icon), identifier: name) { _ in Page() }
    }
    let search = option("SEARCH", "plain")
    if search != "none" {
      let tab = UISearchTab { _ in
        search == "plain" ? Page() : UINavigationController(rootViewController: Searching())
      }
      tab.automaticallyActivatesSearch = search == "active"
      tabs.append(tab)
    }
    let bar = UITabBarController(tabs: tabs)
    if search == "prominent" { bar.setValue("search", forKey: "prominentTabIdentifier") }
    return bar
  }

  private func mark(_ name: String) {
    FileManager.default.createFile(atPath: NSHomeDirectory() + "/Documents/" + name, contents: nil)
  }
}

final class App: UIResponder, UIApplicationDelegate {
  func application(_: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = Scene.self
    return configuration
  }
}
