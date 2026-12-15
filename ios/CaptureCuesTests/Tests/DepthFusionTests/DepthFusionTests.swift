import simd
import XCTest
@testable import DepthFusion

/// A 5 x 4 x 2.6 m room (SYNTHETIC) seen by a camera whose depth model gives only relative values, as the real one does.
final class DepthFusionTests: XCTestCase {
    let lo = simd_float3(0, 0, 0), hi = simd_float3(5, 2.6, 4)
    var seed: UInt64 = 42
    func rnd() -> Float { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; return Float(seed % 1_000_000) / 1_000_000 }

    func view(_ at: simd_float3, yaw: Float, pitch: Float = -0.15) -> DepthView {
        var t = simd_float4x4(simd_quatf(angle: yaw, axis: simd_float3(0, 1, 0)) * simd_quatf(angle: pitch, axis: simd_float3(1, 0, 0)))
        t.columns.3 = simd_float4(at, 1)
        return DepthView(width: 120, height: 90, fx: 100, fy: 100, cx: 60, cy: 45, toWorld: t)
    }
    /// distance in front of the camera to the walls, floor and ceiling
    func truth(_ v: DepthView) -> [Float] {
        (0..<v.width * v.height).map { i in
            let p = v.point(Float(i % v.width) + 0.5, Float(i / v.width) + 0.5, 1) - v.position
            let t = simd_max((lo - v.position) / p, (hi - v.position) / p)
            return min(t.x, t.y, t.z)
        }
    }

    func testScaleIsFoundThroughWrongPoints() throws {
        var s: [DepthAnchor] = []
        for i in 0..<60 { let z = 0.8 + 4 * rnd(); s.append(DepthAnchor(m: (1 / z - 0.05) / 0.9, z: i % 4 == 0 ? z * 1.7 : z * (1 + 0.02 * (rnd() - 0.5)), u: 0, v: 0)) }
        let f = try XCTUnwrap(DepthScale.fit(s))
        XCTAssertEqual(f.a, 0.9, accuracy: 0.03)
        XCTAssertEqual(f.b, 0.05, accuracy: 0.015)
        XCTAssertEqual(f.agree, 0.75, accuracy: 0.06)
        XCTAssertNil(DepthScale.fit(Array(s.prefix(5))))
    }

    func testRoomNetLiesOnItsWalls() throws {
        let room = RoomVolume()
        for k in 0..<72 {
            let turn = Float(k) / 72 * 2 * .pi, v = view(simd_float3(2.5 + 0.8 * sin(turn), 1.4, 2 + 0.6 * cos(turn)), yaw: turn, pitch: k % 3 == 0 ? -0.5 : k % 3 == 1 ? 0 : 0.3)
            let z = truth(v), shift = 0.04 * (rnd() - 0.5), m = z.map { (1 / $0 - 0.1 - shift) / 0.7 * (1 + 0.04 * (self.rnd() - 0.5)) }
            let known = (0..<70).map { _ -> DepthAnchor in let x = Int(self.rnd() * 119), y = Int(self.rnd() * 89), i = y * 120 + x; return DepthAnchor(m: m[i], z: z[i] * (self.rnd() < 0.15 ? 1.5 : 1), u: Float(x), v: Float(y)) }
            let f = try XCTUnwrap(DepthScale.fit(known))
            room.add(f.metres(m, width: 120, height: 90, anchors: known, farthest: 4.5), v)
        }
        var points: [simd_float3] = [], squares = 0
        for k in room.blocks.keys { let n = room.net(k); points += n.points; squares += n.quads.count / 4; XCTAssertTrue(n.quads.allSatisfy { Int($0) < n.points.count }) }
        let off = points.map { p in simd_reduce_min(simd_min(simd_abs(p - lo), simd_abs(p - hi))) }.sorted()
        XCTAssertLessThan(off[off.count / 2], 0.03)
        XCTAssertLessThan(off[off.count * 95 / 100], 0.10)
        // the net covers the room: its surface is 86.8 m², a square is 6 x 6 cm
        XCTAssertGreaterThan(Float(squares) * 0.0036, 60)
        let d = try XCTUnwrap(room.cast(simd_float3(2.5, 1.4, 2), simd_float3(1, 0, 0), reach: 6))
        XCTAssertEqual(d, 2.5, accuracy: 0.05)
    }

    func testWhatIsSeenThroughIsCleared() {
        let room = RoomVolume(), v = view(simd_float3(2.5, 1.4, 3.5), yaw: 0, pitch: 0)
        for _ in 0..<6 { room.add([Float](repeating: 1.2, count: 120 * 90), v) } // a wrong surface in mid-air
        XCTAssertEqual(room.cast(v.position, simd_float3(0, 0, -1), reach: 5) ?? 0, 1.2, accuracy: 0.05)
        for _ in 0..<40 { room.add(truth(v), v) }
        XCTAssertEqual(room.cast(v.position, simd_float3(0, 0, -1), reach: 5) ?? 0, 3.5, accuracy: 0.06)
    }
}
