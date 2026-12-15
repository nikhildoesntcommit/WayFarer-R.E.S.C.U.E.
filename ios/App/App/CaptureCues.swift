import Foundation

/// SCAN-25 (B3). The cues shown over the Space capture while it runs: what to do now for a better capture. Pure (no
/// ARKit or RoomPlan here), so the rules are tested on the Mac (ios/CaptureCuesTests). The capture screen feeds it what
/// RoomPlan and ARKit report.
///
/// Thresholds, and where they come from:
/// - slow down: the phone moving faster than 0.5 m/s over the last half second (ASSUMED walking pace for a careful
///   scan), or RoomPlan's own "slow down" instruction;
/// - distance: closer than 1 m to the nearest wall measured so far, or RoomPlan's "move away" instruction: step back;
///   RoomPlan's "move closer" instruction: move closer (the owner's 1 to 2 m; the distance is shown);
/// - light: ARKit's light estimate below 50, or RoomPlan's "turn on a light". ARKit's estimate is not a lux reading; it
///   is used as if it were about lux until it is compared with a light meter (UNVALIDATED, see the device notes);
/// - area: the rooms captured so far cover more than 186 m² (about 2,000 sq ft, the size RoomPlan is meant for).
public enum Cue: Equatable {
    case slowDown
    case closer(metres: Double)
    case further(metres: Double)
    case tooDark
    case lowTexture
    case large(squareMetres: Int)
}

public struct CueInput: Equatable {
    /// RoomPlan's latest instruction: "slowDown", "moveCloseToWall", "moveAwayFromWall", "turnOnLight", "lowTexture", "normal"
    public var instruction: String?
    /// the phone's speed over the last half second, m/s
    public var speedMps: Double?
    /// distance from the phone to the nearest wall captured so far, m
    public var nearestWallM: Double?
    /// ARKit's ambient light estimate
    public var lightEstimate: Double?
    /// floor area of the rooms captured so far, m²
    public var areaM2: Double

    public init(instruction: String? = nil, speedMps: Double? = nil, nearestWallM: Double? = nil, lightEstimate: Double? = nil, areaM2: Double = 0) {
        self.instruction = instruction
        self.speedMps = speedMps
        self.nearestWallM = nearestWallM
        self.lightEstimate = lightEstimate
        self.areaM2 = areaM2
    }
}

public enum CaptureCues {
    public static let fastMps = 0.5
    public static let nearM = 1.0
    public static let darkEstimate = 50.0
    public static let largeM2 = 186.0

    /// The cues that apply now, most pressing first (only the first is shown).
    public static func cues(_ i: CueInput) -> [Cue] {
        var out: [Cue] = []
        if i.areaM2 > largeM2 { out.append(.large(squareMetres: Int(i.areaM2.rounded()))) }
        if i.instruction == "turnOnLight" || (i.lightEstimate.map { $0 < darkEstimate } ?? false) { out.append(.tooDark) }
        if i.instruction == "slowDown" || (i.speedMps.map { $0 > fastMps } ?? false) { out.append(.slowDown) }
        // too close, measured or as RoomPlan says; too far only when RoomPlan also says so (a large room is not a fault)
        if let d = i.nearestWallM, d < nearM { out.append(.further(metres: d)) }
        else if i.instruction == "moveAwayFromWall" { out.append(.further(metres: i.nearestWallM ?? 0)) }
        else if i.instruction == "moveCloseToWall" { out.append(.closer(metres: i.nearestWallM ?? 0)) }
        if i.instruction == "lowTexture" { out.append(.lowTexture) }
        return out
    }

    public static func text(_ c: Cue) -> String {
        switch c {
        case .slowDown: return "Slow down: move the phone slowly and smoothly."
        case .further(let d): return d > 0 ? String(format: "Step back: %.1f m from the wall; keep 1 to 2 m.", d) : "Step back from the wall: keep 1 to 2 m."
        case .closer(let d): return d > 0 ? String(format: "Move closer: %.1f m from the wall; keep 1 to 2 m.", d) : "Move closer to the walls: keep 1 to 2 m."
        case .tooDark: return "Too dark to measure well: turn on the lights."
        case .lowTexture: return "Point at walls with some detail; plain surfaces are hard to measure."
        case .large(let a): return "These rooms cover about \(a) m², more than the 186 m² one capture is meant for: finish here and capture the rest separately."
        }
    }
}
