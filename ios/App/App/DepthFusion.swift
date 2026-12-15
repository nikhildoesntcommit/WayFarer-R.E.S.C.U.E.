import Foundation
import simd

// The whole-room net on a phone without LiDAR. A depth model gives a picture of how far everything is, but only up to an
// unknown scale and shift. ARKit's tracking knows true distances to a few points in the same picture. Put together, each
// picture becomes depth in metres (DepthScale), and the pictures become one surface (RoomVolume), which is the net.
//
// No ARKit in this file: it is the same code in the app and in the Mac tests (ios/CaptureCuesTests).

/// A depth picture's camera. ARKit's convention: x right, y up, the camera looks along -z. Pixels from the top left.
struct DepthView {
    var width: Int, height: Int
    var fx: Float, fy: Float, cx: Float, cy: Float
    var toWorld: simd_float4x4

    var position: simd_float3 { simd_make_float3(toWorld.columns.3) }
    /// the world point at pixel (u, v), `z` metres in front of the camera
    func point(_ u: Float, _ v: Float, _ z: Float) -> simd_float3 {
        simd_make_float3(toWorld * simd_float4((u - cx) / fx * z, -(v - cy) / fy * z, -z, 1))
    }
    /// pixel and distance in front of the camera
    static func project(_ p: simd_float3, _ toCamera: simd_float4x4, _ v: DepthView) -> simd_float3? {
        let c = toCamera * simd_float4(p, 1)
        guard c.z < -0.05 else { return nil }
        return simd_float3(v.fx * c.x / -c.z + v.cx, v.fy * -c.y / -c.z + v.cy, -c.z)
    }
}

/// A place in the picture whose true distance is known: the model's value there, the distance in metres, the pixel.
struct DepthAnchor { var m: Float; var z: Float; var u: Float; var v: Float; var weight: Float = 1 }

/// Turns the model's values into metres. The model gives inverse depth up to a scale and a shift: 1/z = a m + b.
struct DepthScale {
    var a: Float, b: Float
    /// share of the known distances it agrees with, and the typical relative error on those
    var agree: Float, error: Float
    static let tolerance: Float = 0.1

    static func fit(_ s: [DepthAnchor], min: Int = 12) -> DepthScale? {
        guard s.count >= min else { return nil }
        var seed: UInt64 = 0x9E37_79B9_7F4A_7C15
        func next(_ n: Int) -> Int { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; return Int(seed % UInt64(n)) }
        func off(_ a: Float, _ b: Float, _ p: DepthAnchor) -> Float { abs((a * p.m + b) * p.z - 1) }
        let lo = s.map(\.m).min()!, hi = s.map(\.m).max()!
        var best: (score: Float, a: Float, b: Float) = (0, 0, 0)
        for _ in 0..<160 {
            let p = s[next(s.count)], q = s[next(s.count)]
            guard abs(p.m - q.m) > 0.12 * (hi - lo), hi > lo else { continue }
            let a = (1 / p.z - 1 / q.z) / (p.m - q.m), b = 1 / p.z - a * p.m
            guard a > 0 else { continue }
            var score: Float = 0
            for r in s { let e = off(a, b, r); if e < tolerance { score += r.weight * (1 - e / tolerance) } }
            if score > best.score { best = (score, a, b) }
        }
        guard best.score > 0 else { return nil }
        var a = best.a, b = best.b
        // refined on the points that agree, by least relative error
        for _ in 0..<3 {
            var mm: Float = 0, m1: Float = 0, one: Float = 0, ym: Float = 0, y: Float = 0
            for r in s where off(a, b, r) < tolerance {
                let w = r.weight, zm = r.z * r.m
                mm += w * zm * zm; m1 += w * zm * r.z; one += w * r.z * r.z; ym += w * zm; y += w * r.z
            }
            let det = mm * one - m1 * m1
            guard abs(det) > 1e-9 else { break }
            let a2 = (ym * one - y * m1) / det, b2 = (mm * y - m1 * ym) / det
            guard a2 > 0 else { break }
            a = a2; b = b2
        }
        var kept: [Float] = []
        for r in s { let e = off(a, b, r); if e < tolerance { kept.append(e) } }
        guard kept.count >= min else { return nil }
        kept.sort()
        return DepthScale(a: a, b: b, agree: Float(kept.count) / Float(s.count), error: kept[kept.count / 2])
    }

    /// The whole picture in metres (0 = unknown), bent a little in each region so that it passes through the known points there.
    func metres(_ m: [Float], width: Int, height: Int, anchors: [DepthAnchor], farthest: Float) -> [Float] {
        let gw = 8, gh = 6, reach = Float(width) * 0.16
        var grid = [Float](repeating: 1, count: gw * gh)
        let good = anchors.compactMap { p -> (u: Float, v: Float, r: Float, w: Float)? in
            let q = (a * p.m + b) * p.z
            return abs(q - 1) < DepthScale.tolerance ? (p.u, p.v, 1 / q, p.weight) : nil
        }
        for j in 0..<gh { for i in 0..<gw {
            let u = Float(i) / Float(gw - 1) * Float(width - 1), v = Float(j) / Float(gh - 1) * Float(height - 1)
            var sw: Float = 1.5, s: Float = 1.5
            for g in good { let k = g.w * exp(-((g.u - u) * (g.u - u) + (g.v - v) * (g.v - v)) / (2 * reach * reach)); sw += k; s += k * g.r }
            grid[j * gw + i] = s / sw
        } }
        var out = [Float](repeating: 0, count: width * height)
        for y in 0..<height {
            let gy = Float(y) / Float(height - 1) * Float(gh - 1), j = Swift.min(gh - 2, Int(gy)), fy = gy - Float(j)
            for x in 0..<width {
                let gx = Float(x) / Float(width - 1) * Float(gw - 1), i = Swift.min(gw - 2, Int(gx)), fx = gx - Float(i)
                let top = grid[j * gw + i] * (1 - fx) + grid[j * gw + i + 1] * fx, low = grid[(j + 1) * gw + i] * (1 - fx) + grid[(j + 1) * gw + i + 1] * fx
                let inv = (a * m[y * width + x] + b) / (top * (1 - fy) + low * fy)
                let z = inv > 1e-3 ? 1 / inv : 0
                out[y * width + x] = z > 0.2 && z <= farthest ? z : 0
            }
        }
        // the edge between a near thing and the wall behind it is smeared by the model: no surface is there
        var clean = out
        for y in 1..<(height - 1) { for x in 1..<(width - 1) {
            let k = y * width + x, z = out[k]
            guard z > 0 else { continue }
            let dx = abs(out[k + 1] - out[k - 1]), dy = abs(out[k + width] - out[k - width])
            if max(dx, dy) > 0.12 * z { clean[k] = 0 }
        } }
        return clean
    }
}

/// The captured surface: distances to it on a grid of small cubes, kept only near surfaces (a truncated signed distance
/// field in blocks of 8 x 8 x 8). Each new picture moves the surface a little, so errors of single pictures average out,
/// and what was seen through is cleared again.
final class RoomVolume {
    static let side = 8
    static let n = side * side * side
    typealias Key = SIMD3<Int32>
    final class Block {
        var d: [Float]
        var w: [Float]
        init() { d = .init(repeating: 1, count: RoomVolume.n); w = .init(repeating: 0, count: RoomVolume.n) }
    }

    let voxel: Float
    private(set) var blocks: [Key: Block] = [:]
    /// blocks changed since `takeChanged` was last called: their net is drawn again
    private var changed: Set<Key> = []
    /// a surface counts once this much has been seen of it
    var sure: Float = 1.5

    init(voxel: Float = 0.06) { self.voxel = voxel }

    private var blockM: Float { voxel * Float(RoomVolume.side) }
    private func truncation(_ z: Float) -> Float { max(3 * voxel, 0.07 * z) }
    private static func floorDiv(_ a: Int32) -> Int32 { a >> 3 }

    private func key(_ p: simd_float3) -> Key { let q = (p / blockM).rounded(.down); return Key(Int32(q.x), Int32(q.y), Int32(q.z)) }

    /// Add one depth picture (metres, 0 = unknown).
    func add(_ depth: [Float], _ view: DepthView) {
        // blocks near the surfaces seen
        var near: Set<Key> = []
        let eye = view.position
        var lastKey: Key?
        for y in stride(from: 1, to: view.height, by: 2) { for x in stride(from: 1, to: view.width, by: 2) {
            let z = depth[y * view.width + x]
            guard z > 0 else { continue }
            let p = view.point(Float(x) + 0.5, Float(y) + 0.5, z), dir = simd_normalize(p - eye), t = truncation(z)
            var s = -t
            while s <= t { let k = key(p + dir * s); if k != lastKey { near.insert(k); lastKey = k }; s += blockM * 0.5 }
        } }
        for k in near where blocks[k] == nil { blocks[k] = Block() }
        // every block in view: moved towards this picture's surface, or cleared where the camera saw through it
        let toCamera = view.toWorld.inverse
        let w = Float(view.width), h = Float(view.height), half = blockM * 0.5, radius = blockM * 0.87
        for (k, b) in blocks {
            let origin = simd_float3(Float(k.x), Float(k.y), Float(k.z)) * blockM
            let c = toCamera * simd_float4(origin + half, 1)
            guard -c.z > -radius, -c.z < 7 else { continue }
            if -c.z > radius * 2 {
                let u = view.fx * c.x / -c.z + view.cx, v = view.fy * -c.y / -c.z + view.cy, r = radius * max(view.fx, view.fy) / (-c.z - radius)
                if u < -r || v < -r || u > w + r || v > h + r { continue }
            }
            var touched = false
            let ex = simd_make_float3(toCamera.columns.0) * voxel, ey = simd_make_float3(toCamera.columns.1) * voxel, ez = simd_make_float3(toCamera.columns.2) * voxel
            let start = simd_make_float3(toCamera * simd_float4(origin + voxel * 0.5, 1))
            b.d.withUnsafeMutableBufferPointer { d in b.w.withUnsafeMutableBufferPointer { ww in depth.withUnsafeBufferPointer { dep in
                var i = 0
                for z in 0..<8 { for y in 0..<8 {
                    var q = start + ey * Float(y) + ez * Float(z)
                    for _ in 0..<8 {
                        defer { q += ex; i += 1 }
                        let far = -q.z
                        guard far > 0.15 else { continue }
                        let u = view.fx * q.x / far + view.cx, v = view.fy * -q.y / far + view.cy
                        guard u >= 0, v >= 0, u < w, v < h else { continue }
                        let z0 = dep[Int(v) * view.width + Int(u)]
                        guard z0 > 0 else { continue }
                        let t = truncation(z0), s = z0 - far
                        guard s > -t else { continue }
                        // errors grow with the square of the distance, so a near look counts for more; that a place is
                        // empty is as sure as the place itself is near, however far the wall behind it
                        let r = 1.5 / (s > t ? far : z0), weight = min(1, r * r)
                        let old = ww[i]
                        let add = s > t ? weight * 0.5 : weight
                        d[i] = (d[i] * old + min(1, s / t) * add) / (old + add)
                        ww[i] = min(24, old + add)
                        touched = true
                    }
                } }
            } } }
            if touched { changed.insert(k) }
        }
    }

    /// the distance field at a point: nil where nothing is known
    private func value(_ p: simd_float3) -> Float? {
        let g = (p / voxel).rounded(.down)
        let x = Int32(g.x), y = Int32(g.y), z = Int32(g.z)
        guard let b = blocks[Key(x >> 3, y >> 3, z >> 3)] else { return nil }
        let i = Int((z & 7) * 64 + (y & 7) * 8 + (x & 7))
        return b.w[i] >= sure ? b.d[i] : nil
    }

    /// how far along a ray the surface is; nil when the ray meets nothing known within `reach`
    func cast(_ from: simd_float3, _ dir: simd_float3, reach: Float) -> Float? {
        var t: Float = 0.2, last: (t: Float, d: Float)?
        while t < reach {
            guard let d = value(from + dir * t) else { last = nil; t += voxel * 1.5; continue }
            if d <= 0 {
                guard let l = last, l.d > 0 else { return nil } // met from behind
                return l.t + (t - l.t) * l.d / (l.d - d)
            }
            last = (t, d)
            t += voxel * (d > 0.9 ? 1.5 : 0.5)
        }
        return nil
    }

    func takeChanged() -> Set<Key> { defer { changed = [] }; return changed }
    /// blocks whose net may look different when this one has changed: itself and those before it on each side
    static func affected(_ k: Key) -> [Key] {
        var out: [Key] = []
        for x in Int32(-1)...1 { for y in Int32(-1)...1 { for z in Int32(-1)...1 { out.append(k &+ Key(x, y, z)) } } }
        return out
    }

    struct Net { var points: [simd_float3] = []; var quads: [UInt32] = [] }

    /// The surface in one block as a net of squares (naive surface nets): one knot in each cube the surface passes
    /// through, and a square round every edge of the grid it crosses. Four indices a square.
    func net(_ k: Key) -> Net {
        var out = Net()
        guard blocks[k] != nil else { return out }
        // this block with one layer of its neighbours on every side
        let m = 10
        var d = [Float](repeating: 0, count: m * m * m), known = [Bool](repeating: false, count: m * m * m)
        for dz in Int32(-1)...1 { for dy in Int32(-1)...1 { for dx in Int32(-1)...1 {
            guard let b = blocks[k &+ Key(dx, dy, dz)] else { continue }
            let r = { (o: Int32) -> ClosedRange<Int> in o < 0 ? 7...7 : o > 0 ? 0...0 : 0...7 }
            for z in r(dz) { for y in r(dy) { for x in r(dx) {
                let i = z * 64 + y * 8 + x
                guard b.w[i] >= sure else { continue }
                let j = (z + 8 * Int(dz) + 1) * m * m + (y + 8 * Int(dy) + 1) * m + x + 8 * Int(dx) + 1
                d[j] = b.d[i]; known[j] = true
            } } }
        } } }
        let corner = [0, 1, m, m + 1, m * m, m * m + 1, m * m + m, m * m + m + 1]
        let origin = simd_float3(Float(k.x), Float(k.y), Float(k.z)) * blockM - voxel * 0.5
        var knot = [Int32](repeating: -1, count: m * m * m)
        for z in 0..<9 { for y in 0..<9 { for x in 0..<9 {
            let i = z * m * m + y * m + x
            var inside = 0, ok = true
            for c in corner { if !known[i + c] { ok = false; break }; if d[i + c] <= 0 { inside += 1 } }
            guard ok, inside > 0, inside < 8 else { continue }
            var sum = simd_float3(), count: Float = 0
            for a in 0..<8 { for bit in [1, 2, 4] where a & bit == 0 {
                let p = d[i + corner[a]], q = d[i + corner[a | bit]]
                guard (p <= 0) != (q <= 0) else { continue }
                var at = simd_float3(Float(a & 1), Float((a >> 1) & 1), Float((a >> 2) & 1))
                let t = p / (p - q)
                if bit == 1 { at.x = t } else if bit == 2 { at.y = t } else { at.z = t }
                sum += at; count += 1
            } }
            knot[i] = Int32(out.points.count)
            out.points.append(origin + (simd_float3(Float(x), Float(y), Float(z)) + sum / count) * voxel)
        } } }
        let step = [1, m, m * m]
        for z in 1..<9 { for y in 1..<9 { for x in 1..<9 {
            let i = z * m * m + y * m + x
            guard known[i] else { continue }
            for axis in 0..<3 {
                guard known[i + step[axis]], (d[i] <= 0) != (d[i + step[axis]] <= 0) else { continue }
                let u = step[(axis + 1) % 3], v = step[(axis + 2) % 3]
                let q = [knot[i], knot[i - u], knot[i - u - v], knot[i - v]]
                if q.allSatisfy({ $0 >= 0 }) { out.quads.append(contentsOf: q.map(UInt32.init)) }
            }
        } } }
        return out
    }
}
