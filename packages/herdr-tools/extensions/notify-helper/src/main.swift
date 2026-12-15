// herdr-notify: space별로 접히는(threadIdentifier) macOS 알림 헬퍼.
//  - --remove id1,id2,...: 그 id의 알림을 알림센터(전달됨)와 예약 목록에서 지우고 종료한다.
//  - --delivered: 알림센터에 남은 알림 id를 한 줄에 하나씩 출력하고 종료한다(테스트·디버그용).
//  - 인자가 있으면(--title 등) 알림을 올리고 종료한다.
//  - 알림을 클릭하면 macOS가 이 앱을 다시 띄우고, 그때 userInfo의 명령으로 에이전트에 포커스한다.
import Cocoa
import UserNotifications

let herdrBundleID = "dev.herdr.app"

// 값 없는 플래그(--delivered)는 뒤 인자를 먹지 않도록 따로 처리한다.
let flagOnly: Set<String> = ["delivered"]

func parseArgs() -> [String: String] {
    var out: [String: String] = [:]
    var it = CommandLine.arguments.dropFirst().makeIterator()
    while let k = it.next() {
        guard k.hasPrefix("--") else { continue }
        let name = String(k.dropFirst(2))
        if flagOnly.contains(name) { out[name] = ""; continue }
        guard let v = it.next() else { continue }
        out[name] = v
    }
    return out
}

final class Delegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    let args = parseArgs()
    let center = UNUserNotificationCenter.current()

    func applicationDidFinishLaunching(_ n: Notification) {
        center.delegate = self
        if let ids = args["remove"] {
            remove(ids.split(separator: ",").map(String.init))
        } else if args["delivered"] != nil {
            listDelivered()
        } else if args["title"] != nil {
            post()
        } else {
            // 클릭으로 실행된 경우: didReceive가 오기를 잠깐 기다렸다가 끝낸다.
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { exit(0) }
        }
    }

    // 알림센터(전달됨)와 예약 목록에서 지운다. 알림 권한 요청은 하지 않는다.
    // 프로세스가 바로 끝나면 제거 요청이 유실될 수 있어, getDeliveredNotifications 콜백(요청이
    // 처리된 뒤에 불린다)에서 종료한다.
    func remove(_ ids: [String]) {
        center.removeDeliveredNotifications(withIdentifiers: ids)
        center.removePendingNotificationRequests(withIdentifiers: ids)
        center.getDeliveredNotifications { _ in exit(0) }
    }

    func listDelivered() {
        center.getDeliveredNotifications { list in
            for n in list { print(n.request.identifier) }
            fflush(stdout)
            exit(0)
        }
    }

    func post() {
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { FileHandle.standardError.write(Data("notification permission denied\n".utf8)); exit(3) }
            let c = UNMutableNotificationContent()
            c.title = self.args["title"] ?? ""
            c.subtitle = self.args["subtitle"] ?? ""
            c.body = self.args["body"] ?? ""
            c.sound = .default
            if let t = self.args["thread"] { c.threadIdentifier = t }
            var info: [String: String] = [:]
            for k in ["terminal", "herdr-app"] { if let v = self.args[k] { info[k] = v } }
            c.userInfo = info
            // identifier가 같으면 이전 알림이 교체된다(에이전트당 1개).
            let id = self.args["id"] ?? UUID().uuidString
            self.center.add(UNNotificationRequest(identifier: id, content: c, trigger: nil)) { err in
                if let err = err { FileHandle.standardError.write(Data("\(err)\n".utf8)); exit(1) }
                exit(0)
            }
        }
    }

    func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification,
                                withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .list, .sound])
    }

    func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse,
                                withCompletionHandler done: @escaping () -> Void) {
        let info = r.notification.request.content.userInfo
        if let app = info["herdr-app"] as? String, let terminal = info["terminal"] as? String {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: app)
            let json = try? JSONSerialization.data(withJSONObject: ["terminal": terminal])
            p.arguments = ["do", "agent.focus", String(data: json ?? Data(), encoding: .utf8) ?? "{}"]
            try? p.run()
        }
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: herdrBundleID) {
            NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
        }
        done()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { exit(0) }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = Delegate()
app.delegate = delegate
app.run()
