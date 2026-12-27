import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        #if targetEnvironment(simulator) && CALENDAR_CHECKS
        if CommandLine.arguments.contains("-check-light") { window.overrideUserInterfaceStyle = .light }
        if CommandLine.arguments.contains("-check-dark") { window.overrideUserInterfaceStyle = .dark }
        #endif
        window.rootViewController = CalendarController()
        self.window = window
        window.makeKeyAndVisible()
    }
}
