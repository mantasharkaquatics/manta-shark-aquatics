import UIKit
import Capacitor

/// Opens this app's notification switch in the iPhone's Settings (owner,
/// 2026-12-21): once a family has said no to the phone's question, that is
/// the only place left to turn notifications on (components/PushAsk.tsx).
///
/// JS: Capacitor.Plugins.AppSettings.openNotifications()  -> {}
/// Registered in AppViewController.capacitorDidLoad (SceneDelegate.swift).
@objc(AppSettingsPlugin)
public class AppSettingsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppSettingsPlugin"
    public let jsName = "AppSettings"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "openNotifications", returnType: CAPPluginReturnPromise)
    ]

    @objc func openNotifications(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            // iOS 15 has no address for the notification page: the app's own page there.
            var address = UIApplication.openSettingsURLString
            if #available(iOS 16.0, *) { address = UIApplication.openNotificationSettingsURLString }
            guard let url = URL(string: address) else { call.reject("no settings address"); return }
            UIApplication.shared.open(url, options: [:]) { ok in
                if ok { call.resolve() } else { call.reject("settings did not open") }
            }
        }
    }
}
