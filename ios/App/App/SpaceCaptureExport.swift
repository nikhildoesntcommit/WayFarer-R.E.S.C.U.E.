import Foundation
import RoomPlan
import simd
import UIKit

/// SCAN-23. A RoomPlan capture of one or more rooms, merged by StructureBuilder, written in the app's own capture
/// format ("wayfarer-roomplan", version 1; read by src/scan/roomplan/capture.ts). An explicit format, not RoomPlan's
/// Codable encoding, so that a change in how Apple encodes its types cannot change what the app reads.
/// World frame: metres, y up. `t` is a 4x4 transform, column-major. Every element keeps RoomPlan's identifier.
@available(iOS 17.0, *)
enum SpaceCaptureExport {
    static func json(_ structure: CapturedStructure, capturedAt: Date, continues: String?) throws -> String {
        // which room each element was captured in, by identifier (merged elements may have new ids: then none)
        var roomOf: [UUID: UUID] = [:]
        for room in structure.rooms {
            for s in room.walls + room.doors + room.windows + room.openings + room.floors { roomOf[s.identifier] = room.identifier }
            for o in room.objects { roomOf[o.identifier] = room.identifier }
        }
        var rooms: [[String: Any]] = []
        for room in structure.rooms {
            var r: [String: Any] = ["id": room.identifier.uuidString, "story": room.story]
            if let label = room.sections.first?.label, label != .unidentified { r["label"] = String(describing: label) }
            // the floor's outline in world coordinates: the largest floor surface of the room
            if let floor = room.floors.max(by: { $0.dimensions.x * $0.dimensions.z < $1.dimensions.x * $1.dimensions.z }), floor.polygonCorners.count >= 3 {
                r["floor"] = floor.polygonCorners.map { c -> [Double] in
                    let w = floor.transform * SIMD4<Float>(c.x, c.y, c.z, 1)
                    return [round4(w.x), round4(w.y), round4(w.z)]
                }
            }
            rooms.append(r)
        }
        func surface(_ s: CapturedRoom.Surface) -> [String: Any] {
            var d: [String: Any] = [
                "id": s.identifier.uuidString,
                "w": round4(s.dimensions.x), "h": round4(s.dimensions.y), "d": round4(s.dimensions.z),
                "t": flat(s.transform),
                "story": s.story,
                "confidence": confidence(s.confidence),
            ]
            if let room = roomOf[s.identifier] { d["room"] = room.uuidString }
            if let p = s.parentIdentifier { d["parent"] = p.uuidString }
            if case .door(let isOpen) = s.category { d["isOpen"] = isOpen }
            if s.curve != nil { d["curved"] = true }
            return d
        }
        let objects: [[String: Any]] = structure.objects.map { o in
            var d: [String: Any] = [
                "id": o.identifier.uuidString, "category": String(describing: o.category),
                "w": round4(o.dimensions.x), "h": round4(o.dimensions.y), "d": round4(o.dimensions.z),
                "t": flat(o.transform), "story": o.story, "confidence": confidence(o.confidence),
            ]
            if let room = roomOf[o.identifier] { d["room"] = room.uuidString }
            return d
        }
        var file: [String: Any] = [
            "format": "wayfarer-roomplan",
            "version": 1,
            "capturedAt": Int(capturedAt.timeIntervalSince1970 * 1000),
            "device": "\(UIDevice.current.model), iOS \(UIDevice.current.systemVersion)",
            "rooms": rooms,
            "walls": structure.walls.map(surface),
            "doors": structure.doors.map(surface),
            "windows": structure.windows.map(surface),
            "openings": structure.openings.map(surface),
            "objects": objects,
        ]
        if let continues { file["continues"] = continues }
        let data = try JSONSerialization.data(withJSONObject: file, options: [.sortedKeys])
        return String(decoding: data, as: UTF8.self)
    }

    static func flat(_ m: simd_float4x4) -> [Double] {
        [m.columns.0, m.columns.1, m.columns.2, m.columns.3].flatMap { c in [c.x, c.y, c.z, c.w].map { (Double($0) * 1e6).rounded() / 1e6 } }
    }

    static func round4(_ v: Float) -> Double { (Double(v) * 1e4).rounded() / 1e4 }

    static func confidence(_ c: CapturedRoom.Confidence) -> String {
        switch c {
        case .high: return "high"
        case .medium: return "medium"
        default: return "low"
        }
    }
}
