import UIKit
import XCTest

final class ParallelUITests: XCTestCase {
    @MainActor
    private func capture(_ name: String) {
        var image = XCUIScreen.main.screenshot().pngRepresentation
        // A newly rotated WebKit surface can be temporarily blank.
        for _ in 0..<10 where image.count < 85_000 {
            Thread.sleep(forTimeInterval: 2)
            image = XCUIScreen.main.screenshot().pngRepresentation
        }
        XCTAssertGreaterThan(image.count, 85_000)
        let attachment = XCTAttachment(data: image, uniformTypeIdentifier: "public.png")
        attachment.name = "parallel-\(name).png"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    // Use the test runner's device controls. An app cannot force a multitasking
    // iPad to rotate just by requesting a window geometry change.
    @MainActor
    func testSimulatorRotation() {
        continueAfterFailure = false
        let device = XCUIDevice.shared
        let app = XCUIApplication()
        let pad = UIDevice.current.userInterfaceIdiom == .pad
        defer { device.orientation = .portrait }
        for alternate in [false, true] {
            device.orientation = .portrait
            app.launchArguments = [pad != alternate ? "-check-dark" : "-check-light"]
            app.launch()
            XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 45))
            // Allow the first frame and the accessibility tree to arrive together.
            _ = app.buttons["日历显示"].waitForExistence(timeout: 35)
            Thread.sleep(forTimeInterval: 1.5)
            device.orientation = .landscapeLeft
            for _ in 0..<40 {
                if app.frame.width > app.frame.height { break }
                Thread.sleep(forTimeInterval: 0.3)
            }
            Thread.sleep(forTimeInterval: 2.5)
            capture(alternate ? "14-alt-landscape" : "11-landscape")
            XCTAssertGreaterThan(app.frame.width, app.frame.height)
            device.orientation = .portrait
            for _ in 0..<40 {
                if app.frame.width < app.frame.height { break }
                Thread.sleep(forTimeInterval: 0.3)
            }
            Thread.sleep(forTimeInterval: 1.5)
            if !alternate { capture("12-return") }
            XCTAssertLessThan(app.frame.width, app.frame.height)
            if alternate {
                let add = app.buttons["新建日程"].firstMatch
                if add.exists && add.isHittable {
                    add.tap()
                    let field = app.textFields.firstMatch
                    if field.waitForExistence(timeout: 6) && field.isHittable {
                        field.tap()
                        if app.keyboards.firstMatch.waitForExistence(timeout: 5) {
                            Thread.sleep(forTimeInterval: 2.5)
                            capture("15-keyboard")
                        }
                    }
                }
            }
            app.terminate()
        }
    }

    // Run only on a newly created simulator. The process must restore its own
    // data after termination, without a test bridge or an injected web store.
    @MainActor
    func testOfflineCalendar() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let device = XCUIDevice.shared
        let pad = UIDevice.current.userInterfaceIdiom == .pad
        device.orientation = .portrait
        defer { device.orientation = .portrait }

        func see(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(element.waitForExistence(timeout: 12), "Missing \(element)", file: file, line: line)
        }

        func button(_ name: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "label == %@", name)).firstMatch
        }

        func tap(_ name: String) {
            let control = button(name)
            see(control)
            control.tap()
        }

        func card(_ title: String, _ kind: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "\(title)，\(kind)，")).firstMatch
        }

        func launch() {
            app.launch()
            see(app.webViews.firstMatch)
            see(button("新建日程"))
        }

        // Return submits an HTML form and avoids tapping through a software
        // keyboard. If the keyboard only dismisses, tap the visible submit action.
        func submit(_ fieldName: String, _ text: String, _ action: String, _ screenshot: String) {
            let field = app.textFields[fieldName]
            see(field)
            field.tap()
            field.typeText(text)
            capture(screenshot)
            field.typeText("\n")
            let dismissed = XCTNSPredicateExpectation(
                predicate: NSPredicate(format: "exists == false"), object: button(action))
            if XCTWaiter.wait(for: [dismissed], timeout: 2) == .timedOut { tap(action) }
        }

        func review() -> XCUIElement {
            if button("复盘").exists { tap("复盘") }
            let heading = NSPredicate(format: "label == %@", "今日复盘")
            see(app.descendants(matching: .any).matching(heading).firstMatch)
            let note = app.textViews.firstMatch
            see(note)
            return note
        }

        launch()
        XCTAssertLessThan(app.frame.width, app.frame.height)
        let schedule = button("日程")
        see(schedule)
        if pad {
            // The selected 11-inch iPad has a leading rail in portrait.
            XCTAssertLessThan(schedule.frame.maxX, button("今天").frame.minX)
            XCTAssertLessThan(schedule.frame.midY, button("复盘").frame.midY)
        } else {
            XCTAssertGreaterThan(schedule.frame.midY, app.frame.height * 0.75)
            XCTAssertLessThan(schedule.frame.midX, button("复盘").frame.midX)
        }
        capture("01-portrait")

        // Use tomorrow's empty day so editing doesn't depend on the host clock
        // or on the position of an example entry in today's timeline.
        tap("后一天")
        tap("新建日程")
        tap("计划")
        submit("名称", "Plan782", "添加", "02-add")
        let original = card("Plan782", "计划")
        see(original)
        original.tap()
        submit("名称", "B", "保存", "03-edit")
        let edited = card("Plan782B", "计划")
        see(edited)
        capture("04-tomorrow")
        tap("今天")
        XCTAssertFalse(edited.exists)

        tap("开始计时")
        see(button("暂停"))
        capture("05-running")
        tap("暂停")
        see(button("继续"))
        capture("06-paused")
        app.terminate()
        launch()
        see(button("继续"))
        tap("继续")
        see(button("暂停"))
        tap("完成并记录")
        see(button("保存记录"))
        if button("其他事项").exists { tap("其他事项") }
        submit("实际事项", "Focus521", "保存记录", "07-finish")
        let record = card("Focus521", "实际记录")
        see(record)
        see(button("开始计时"))
        let note = review()
        note.tap()
        note.typeText("Review831")
        XCTAssertEqual(note.value as? String, "Review831")
        capture("08-review")

        app.terminate()
        launch()
        see(record)
        see(button("开始计时"))
        XCTAssertEqual(review().value as? String, "Review831")
        capture("09-restored-review")
        if schedule.exists { tap("日程") }
        tap("后一天")
        see(edited)
        XCTAssertFalse(original.exists)
        capture("10-restored-plan")

        device.orientation = .landscapeLeft
        see(edited)
        XCTAssertGreaterThan(app.frame.width, app.frame.height)
        if pad && app.frame.width >= 1140 {
            see(button("添加待办"))
            XCTAssertLessThan(button("添加待办").frame.midX, edited.frame.midX)
            XCTAssertGreaterThan(button("开始计时").frame.midX, edited.frame.midX)
        }
        capture("11-landscape")
        device.orientation = .portrait
        see(edited)
        XCTAssertLessThan(app.frame.width, app.frame.height)
        tap("今天")
        see(record)
        capture("12-return")
    }
}
