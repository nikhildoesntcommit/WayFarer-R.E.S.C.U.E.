import XCTest
@testable import CaptureCues

final class CaptureCuesTests: XCTestCase {
    func testNothingWhenAllIsWell() {
        XCTAssertEqual(CaptureCues.cues(CueInput(instruction: "normal", speedMps: 0.3, nearestWallM: 1.5, lightEstimate: 800, areaM2: 40)), [])
    }

    func testSlowDownFromSpeedOrFromRoomPlan() {
        XCTAssertEqual(CaptureCues.cues(CueInput(speedMps: 0.8)), [.slowDown])
        XCTAssertEqual(CaptureCues.cues(CueInput(speedMps: 0.5)), [])
        XCTAssertEqual(CaptureCues.cues(CueInput(instruction: "slowDown", speedMps: 0.2)), [.slowDown])
    }

    func testOneToTwoMetresFromTheWalls() {
        XCTAssertEqual(CaptureCues.cues(CueInput(nearestWallM: 0.6)), [.further(metres: 0.6)])
        XCTAssertEqual(CaptureCues.cues(CueInput(nearestWallM: 1.0)), [])
        XCTAssertEqual(CaptureCues.cues(CueInput(instruction: "moveAwayFromWall")), [.further(metres: 0)])
        XCTAssertEqual(CaptureCues.cues(CueInput(instruction: "moveCloseToWall", nearestWallM: 3.2)), [.closer(metres: 3.2)])
        // a big room alone is not a fault: only when RoomPlan asks to come closer
        XCTAssertEqual(CaptureCues.cues(CueInput(nearestWallM: 3.2)), [])
    }

    func testDarkFromTheEstimateOrFromRoomPlan() {
        XCTAssertEqual(CaptureCues.cues(CueInput(lightEstimate: 30)), [.tooDark])
        XCTAssertEqual(CaptureCues.cues(CueInput(lightEstimate: 50)), [])
        XCTAssertEqual(CaptureCues.cues(CueInput(instruction: "turnOnLight", lightEstimate: 400)), [.tooDark])
    }

    func testLargeCaptureFirstThenTheRestInOrder() {
        XCTAssertEqual(CaptureCues.cues(CueInput(areaM2: 186)), [])
        XCTAssertEqual(CaptureCues.cues(CueInput(instruction: "slowDown", nearestWallM: 0.5, lightEstimate: 10, areaM2: 190.4)),
                       [.large(squareMetres: 190), .tooDark, .slowDown, .further(metres: 0.5)])
    }

    func testTheWords() {
        XCTAssertEqual(CaptureCues.text(.further(metres: 0.62)), "Step back: 0.6 m from the wall; keep 1 to 2 m.")
        XCTAssertEqual(CaptureCues.text(.closer(metres: 0)), "Move closer to the walls: keep 1 to 2 m.")
        XCTAssertTrue(CaptureCues.text(.large(squareMetres: 200)).contains("200 m²"))
    }
}
