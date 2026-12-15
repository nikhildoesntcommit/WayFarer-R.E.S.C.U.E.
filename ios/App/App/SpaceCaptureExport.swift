import ARKit
import Foundation
import RoomPlan
import simd
import UIKit

/// Something the person, or their walk, told the app about a doorway during the scan: 'exit' (a way out), 'cupboard' (not a
/// door at all) or 'walked' (the phone went through it, so it cannot be a cupboard). Kept by place, since RoomPlan
/// gives elements new ids when rooms are joined.
struct DoorMark { var kind: String; var at: simd_float3 }

/// SCAN-23. A RoomPlan capture of one or more rooms, merged by StructureBuilder, written in the app's own capture
/// format ("wayfarer-roomplan", version 1; read by src/scan/roomplan/capture.ts). An explicit format, not RoomPlan's
/// Codable encoding, so that a change in how Apple encodes its types cannot change what the app reads.
/// World frame: metres, y up. `t` is a 4x4 transform, column-major. Every element keeps RoomPlan's identifier.
///
/// Without LiDAR there is no RoomPlan: the surfaces ARKit finds, and the corners and doorways the person marked, are
/// written as "wayfarer-planes" instead (read by src/scan/roomplan/planes.ts, which makes walls of them).
@available(iOS 17.0, *)
enum SpaceCaptureExport {
    struct Elements {
        var walls: [CapturedRoom.Surface], doors: [CapturedRoom.Surface], windows: [CapturedRoom.Surface], openings: [CapturedRoom.Surface]
        var objects: [CapturedRoom.Object]
        init(_ s: CapturedStructure) { walls = s.walls; doors = s.doors; windows = s.windows; openings = s.openings; objects = s.objects }
        /// the rooms as they were scanned, when they could not be joined (the converter joins doubled walls itself)
        init(_ r: [CapturedRoom]) {
            walls = r.flatMap(\.walls); doors = r.flatMap(\.doors); windows = r.flatMap(\.windows); openings = r.flatMap(\.openings); objects = r.flatMap(\.objects)
        }
    }

    static func json(rooms captured: [CapturedRoom], elements e: Elements, marks: [DoorMark], beyond: (CapturedRoom.Surface) -> Float?, capturedAt: Date, continues: String?) throws -> String {
        // which room each element was captured in, by identifier (merged elements may have new ids: then none)
        var roomOf: [UUID: UUID] = [:]
        for room in captured {
            for s in room.walls + room.doors + room.windows + room.openings + room.floors { roomOf[s.identifier] = room.identifier }
            for o in room.objects { roomOf[o.identifier] = room.identifier }
        }
        var rooms: [[String: Any]] = []
        for room in captured {
            var r: [String: Any] = ["id": room.identifier.uuidString, "story": room.story]
            if let label = room.sections.first?.label, label != .unidentified { r["label"] = String(describing: label) }
            // the floor's outline in world coordinates: the largest floor surface of the room
            if let floor = room.floors.map(outline).max(by: { area($0) < area($1) }), floor.count >= 3 {
                r["floor"] = floor.map(point)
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
        func door(_ s: CapturedRoom.Surface) -> [String: Any] {
            var d = surface(s)
            if let b = beyond(s) { d["beyondM"] = round4(b) }
            return d
        }
        let objects: [[String: Any]] = e.objects.map { o in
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
            "device": device,
            "sensor": "lidar",
            "rooms": rooms,
            "walls": e.walls.map(surface),
            "doors": e.doors.map(door),
            "windows": e.windows.map(surface),
            "openings": e.openings.map(door),
            "objects": objects,
            "marks": marks.map(mark),
        ]
        if let continues { file["continues"] = continues }
        return try text(file)
    }

    /// A surface ARKit found with the camera. Upright ones: `t`'s first axis runs along the wall and its second is up.
    /// Level ones: the first and third axes run along the sides.
    static func plane(_ p: ARPlaneAnchor) -> [String: Any] {
        let normal = simd_make_float3(p.transform.columns.1)
        let vertical = p.alignment == .vertical
        var u: simd_float3, v: simd_float3
        if vertical {
            u = simd_normalize(simd_cross(simd_float3(0, 1, 0), normal))
            v = simd_float3(0, 1, 0)
        } else {
            let r = p.planeExtent.rotationOnYAxis
            let x = p.transform * simd_float4(cos(r), 0, -sin(r), 0)
            u = simd_normalize(simd_float3(x.x, 0, x.z))
            v = simd_normalize(simd_cross(u, simd_float3(0, 1, 0)))
        }
        let pts = p.geometry.boundaryVertices.map { q -> simd_float3 in simd_make_float3(p.transform * simd_float4(q, 1)) }
        let o = simd_make_float3(p.transform * simd_float4(p.center, 1))
        let a = pts.map { simd_dot($0 - o, u) }, b = pts.map { simd_dot($0 - o, v) }
        let a0 = a.min() ?? 0, a1 = a.max() ?? 0, b0 = b.min() ?? 0, b1 = b.max() ?? 0
        let c = o + u * ((a0 + a1) / 2) + v * ((b0 + b1) / 2)
        let n = simd_cross(u, v)
        let t = vertical
            ? simd_float4x4(simd_float4(u, 0), simd_float4(v, 0), simd_float4(n, 0), simd_float4(c, 1))
            : simd_float4x4(simd_float4(u, 0), simd_float4(0, 1, 0, 0), simd_float4(v, 0), simd_float4(c, 1))
        return ["id": p.identifier.uuidString, "kind": kind(p.classification), "vertical": vertical, "w": round4(a1 - a0), "h": round4(b1 - b0), "t": flat(t)]
    }

    static func planes(_ planes: [ARPlaneAnchor], floorY: Float, rooms: [[simd_float3]], doors: [MarkedDoor], capturedAt: Date) throws -> String {
        try text([
            "format": "wayfarer-planes",
            "version": 1,
            "capturedAt": Int(capturedAt.timeIntervalSince1970 * 1000),
            "device": device,
            "floorY": round4(floorY),
            "planes": planes.map(plane),
            "rooms": rooms.map { $0.map(point) },
            "doors": doors.map { ["id": $0.id.uuidString, "a": point($0.a), "b": point($0.b), "exit": $0.exit] as [String: Any] },
        ])
    }

    /// The scan without LiDAR when the whole room was netted (read by src/scan/roomplan/net.ts): what was seen from where, in
    /// centimetres, room by room, with ARKit's flat surfaces and the doorways marked.
    static func net(_ rooms: [[[String: Any]]], planes: [ARPlaneAnchor], floorY: Float?, doors: [MarkedDoor], capturedAt: Date) throws -> String {
        var file: [String: Any] = [
            "format": "wayfarer-net",
            "version": 1,
            "capturedAt": Int(capturedAt.timeIntervalSince1970 * 1000),
            "device": device,
            "planes": planes.map(plane),
            "rooms": rooms.map { ["looks": $0] },
            "doors": doors.map { ["id": $0.id.uuidString, "a": point($0.a), "b": point($0.b), "exit": $0.exit] as [String: Any] },
        ]
        if let floorY { file["floorY"] = round4(floorY) }
        return try text(file)
    }

    static func kind(_ c: ARPlaneAnchor.Classification) -> String {
        switch c {
        case .wall: return "wall"
        case .floor: return "floor"
        case .ceiling: return "ceiling"
        case .table: return "table"
        case .seat: return "seat"
        case .door: return "door"
        case .window: return "window"
        default: return "none"
        }
    }

    /// a floor surface's corners, in world coordinates
    static func outline(_ s: CapturedRoom.Surface) -> [simd_float3] { s.polygonCorners.map { simd_make_float3(s.transform * simd_float4($0, 1)) } }

    /// area of an outline seen from above, m²
    static func area(_ p: [simd_float3]) -> Float {
        guard p.count > 2 else { return 0 }
        return abs(p.indices.reduce(Float(0)) { s, i in let a = p[i], b = p[(i + 1) % p.count]; return s + a.x * b.z - b.x * a.z }) / 2
    }

    private static var device: String { "\(UIDevice.current.model), iOS \(UIDevice.current.systemVersion)" }
    private static func text(_ file: [String: Any]) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: file, options: [.sortedKeys]), as: UTF8.self)
    }
    private static func mark(_ m: DoorMark) -> [String: Any] { ["kind": m.kind, "at": point(m.at)] }
    private static func point(_ p: simd_float3) -> [Double] { [round4(p.x), round4(p.y), round4(p.z)] }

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
