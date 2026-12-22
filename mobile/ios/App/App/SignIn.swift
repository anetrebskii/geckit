import AuthenticationServices
import Capacitor

// Google's sign-in page over the app, in the system's own browser sheet, which hands back the geckit:// link the page ends with.
@objc(SignInPlugin)
public class SignInPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "SignInPlugin"
    public let jsName = "SignIn"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
    ]
    private var session: ASWebAuthenticationSession?

    @objc func open(_ call: CAPPluginCall) {
        guard let url = URL(string: call.getString("url") ?? "") else {
            call.reject("No sign-in page.")
            return
        }
        DispatchQueue.main.async {
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "geckit") { [weak self] back, _ in
                self?.session = nil
                // Closed without signing in, there is no link.
                call.resolve(["url": back?.absoluteString ?? ""])
            }
            session.presentationContextProvider = self
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("The sign-in page could not be opened.")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}
