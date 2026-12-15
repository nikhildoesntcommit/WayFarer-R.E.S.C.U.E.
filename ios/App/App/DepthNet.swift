import ARKit
import CoreImage
import CoreML
import SceneKit

/// The whole-room net without LiDAR, live: takes the camera's pictures a few times a second, has the depth model say how far
/// everything in them is, scales that with what ARKit knows for certain (DepthScale), fuses it (RoomVolume) and draws the
/// net as it grows. Pictures are used in memory and dropped; only points of the finished net are ever written.
///
/// The model is Apple's Core ML build of Depth Anything V2 (small), fetched by `npm run native:model`. Without it in
/// the app, `init` fails and the scan falls back to ARKit's flat surfaces and marked corners.
@available(iOS 17.0, *)
final class DepthNet {
    /// how the camera's picture must be turned to stand upright: the sensor lies on its side when the phone is held upright
    enum Turn { case none, quarter, half }

    /// a place the room was looked at from, kept to say afterwards what was seen from there
    private struct Look { var view: DepthView; var room: Int }

    /// hangs in the scene; holds the net
    let node = SCNNode()
    /// how much of the room has been captured, m²; and the net's upright parts seen from above, for the small map
    private(set) var areaM2: Double = 0
    private(set) var wallDots: [simd_float2] = []
    /// pictures used, and pictures in a row that could not be scaled
    private(set) var used = 0, refused = 0
    /// the phone gets hot: fewer pictures
    private var pause: TimeInterval { switch ProcessInfo.processInfo.thermalState { case .serious: return 0.4; case .critical: return 1; default: return 0.12 } }

    private let model: MLModel
    private let images = CIContext(options: [.cacheIntermediates: false])
    private let queue = DispatchQueue(label: "wayfarer.depthnet", qos: .userInitiated)
    private let volume = RoomVolume()
    private var busy = false, last: TimeInterval = 0, stopped = false
    private var input: CVPixelBuffer?
    private var looks: [Look] = []
    private var tiles: [RoomVolume.Key: (node: SCNNode, squares: Int)] = [:]
    private var dots: [RoomVolume.Key: [simd_float2]] = [:]
    private static let w = 518, h = 392
    /// the depth picture used for fusing
    private static let gridW = 148, gridH = 112
    static let farthestM: Float = 4.5

    init?() {
        guard let url = Bundle.main.url(forResource: "RoomDepth", withExtension: "mlmodelc") else { return nil }
        let c = MLModelConfiguration()
        c.computeUnits = .all
        guard let m = try? MLModel(contentsOf: url, configuration: c) else { return nil }
        model = m
        node.renderingOrder = 5
    }

    func stop() { stopped = true }

    /// Called often on the main thread; takes a picture when the last one is done with.
    func take(_ frame: ARFrame, room: Int, turn: Turn, floorY: Float?) {
        guard !busy, !stopped, frame.timestamp - last > pause, case .normal = frame.camera.trackingState else { return }
        busy = true
        last = frame.timestamp
        let cam = frame.camera, size = cam.imageResolution, k = cam.intrinsics
        let sx = Float(Self.gridW) / Float(size.width), sy = Float(Self.gridH) / Float(size.height)
        let view = DepthView(width: Self.gridW, height: Self.gridH, fx: k[0][0] * sx, fy: k[1][1] * sy, cx: k[2][0] * sx, cy: k[2][1] * sy, toWorld: cam.transform)
        let points = frame.rawFeaturePoints?.points ?? []
        let planes = frame.anchors.compactMap { $0 as? ARPlaneAnchor }.filter { $0.planeExtent.width * $0.planeExtent.height > 0.4 }.map(Flat.init)
        let picture = frame.capturedImage
        queue.async { [self] in
            autoreleasepool { work(picture, view, points, planes, room: room, turn: turn, floorY: floorY) }
            DispatchQueue.main.async { self.busy = false }
        }
    }

    /// a flat surface ARKit has found, for the distances to it
    private struct Flat {
        var inverse: simd_float4x4, centre: simd_float3, half: simd_float2, turn: Float
        init(_ p: ARPlaneAnchor) {
            inverse = p.transform.inverse
            centre = p.center
            half = simd_float2(p.planeExtent.width, p.planeExtent.height) / 2
            turn = p.planeExtent.rotationOnYAxis
        }
        /// how far along the ray it is, inside the part of it that was seen
        func hit(_ from: simd_float3, _ dir: simd_float3) -> Float? {
            let o = simd_make_float3(inverse * simd_float4(from, 1)), d = simd_make_float3(inverse * simd_float4(dir, 0))
            guard abs(d.y) > 0.15 else { return nil }
            let t = -o.y / d.y
            guard t > 0.2, t < 6 else { return nil }
            let q = o + d * t - centre, c = cos(turn), s = sin(turn)
            return abs(c * q.x - s * q.z) < half.x * 0.9 && abs(s * q.x + c * q.z) < half.y * 0.9 ? t : nil
        }
    }

    private func work(_ picture: CVPixelBuffer, _ view: DepthView, _ points: [simd_float3], _ planes: [Flat], room: Int, turn: Turn, floorY: Float?) {
        guard let m = depth(picture, turn) else { return }
        let toCamera = view.toWorld.inverse, eye = view.position
        var known: [DepthAnchor] = []
        for p in points {
            guard let q = DepthView.project(p, toCamera, view), q.x >= 0, q.y >= 0, q.x < Float(view.width), q.y < Float(view.height), q.z > 0.2, q.z < 7 else { continue }
            known.append(DepthAnchor(m: m[Int(q.y) * view.width + Int(q.x)], z: q.z, u: q.x, v: q.y))
        }
        let own = known.count
        for y in stride(from: 6, to: view.height, by: 12) { for x in stride(from: 6, to: view.width, by: 12) {
            let r = view.point(Float(x) + 0.5, Float(y) + 0.5, 1) - eye, l = simd_length(r), dir = r / l
            let value = m[y * view.width + x]
            // the nearest flat surface in this direction; furniture in front of it disagrees and is left out by the fit
            if let t = planes.compactMap({ $0.hit(eye, dir) }).min() { known.append(DepthAnchor(m: value, z: t / l, u: Float(x), v: Float(y), weight: 0.5)) }
            // what has been captured already holds new pictures to it
            if used > 5, let t = volume.cast(eye, dir, reach: 5) { known.append(DepthAnchor(m: value, z: t / l, u: Float(x), v: Float(y), weight: 0.3)) }
        } }
        guard own >= 5 || known.count > 25, let fit = DepthScale.fit(known), fit.agree > 0.45 else {
            DispatchQueue.main.async { self.refused += 1 }
            return
        }
        volume.add(fit.metres(m, width: view.width, height: view.height, anchors: known, farthest: Self.farthestM), view)
        keep(view, room)
        redraw(floorY)
    }

    /// one look every 20 cm or 12 degrees
    private func keep(_ v: DepthView, _ room: Int) {
        if let l = looks.last, l.room == room, simd_distance(l.view.position, v.position) < 0.2,
           simd_dot(simd_make_float3(l.view.toWorld.columns.2), simd_make_float3(v.toWorld.columns.2)) > cos(0.21) { return }
        if looks.count < 3000 { looks.append(Look(view: v, room: room)) }
    }

    /// The model's picture of inverse depth, on the fusing grid, lying as the camera's sensor does.
    private func depth(_ picture: CVPixelBuffer, _ turn: Turn) -> [Float]? {
        var c = CIImage(cvPixelBuffer: picture)
        // the model sees rooms best the right way up
        if turn != .none { c = c.oriented(turn == .quarter ? .right : .down) }
        c = c.transformed(by: CGAffineTransform(translationX: -c.extent.minX, y: -c.extent.minY))
        c = c.transformed(by: CGAffineTransform(scaleX: CGFloat(Self.w) / c.extent.width, y: CGFloat(Self.h) / c.extent.height))
        if input == nil { CVPixelBufferCreate(nil, Self.w, Self.h, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &input) }
        guard let input else { return nil }
        images.render(c, to: input)
        guard let given = try? MLDictionaryFeatureProvider(dictionary: ["image": MLFeatureValue(pixelBuffer: input)]),
              let out = try? model.prediction(from: given).featureValue(for: "depth")?.imageBufferValue else { return nil }
        CVPixelBufferLockBaseAddress(out, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(out, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(out) else { return nil }
        let row = CVPixelBufferGetBytesPerRow(out)
        var grid = [Float](repeating: 0, count: Self.gridW * Self.gridH)
        for y in 0..<Self.gridH { for x in 0..<Self.gridW {
            let u = (Float(x) + 0.5) / Float(Self.gridW), v = (Float(y) + 0.5) / Float(Self.gridH)
            let (a, b) = turn == .quarter ? (1 - v, u) : turn == .half ? (1 - u, 1 - v) : (u, v)
            let i = min(Self.w - 1, Int(a * Float(Self.w))), j = min(Self.h - 1, Int(b * Float(Self.h)))
            grid[y * Self.gridW + x] = Float(base.advanced(by: j * row).assumingMemoryBound(to: Float16.self)[i])
        } }
        return grid
    }

    // MARK: drawing

    private func redraw(_ floorY: Float?) {
        var again: Set<RoomVolume.Key> = []
        for k in volume.takeChanged() { for a in RoomVolume.affected(k) where volume.blocks[a] != nil { again.insert(a) } }
        var made: [(RoomVolume.Key, SCNGeometry, SCNGeometry, Int, [simd_float2])] = []
        var empty: [RoomVolume.Key] = []
        for k in again {
            let n = volume.net(k)
            if n.quads.isEmpty { empty.append(k); continue }
            let points = SCNGeometrySource(vertices: n.points.map { SCNVector3($0.x, $0.y, $0.z) })
            var faces: [UInt32] = [], lines: [UInt32] = []
            for i in stride(from: 0, to: n.quads.count, by: 4) {
                let q = n.quads[i..<(i + 4)].map { $0 }
                faces += [q[0], q[1], q[2], q[0], q[2], q[3]]
                lines += [q[0], q[1], q[1], q[2]] // the other two sides belong to the squares beside it
            }
            let dots = floorY.map { y in n.points.filter { $0.y > y + 1.2 && $0.y < y + 2 }.enumerated().filter { $0.offset % 6 == 0 }.map { simd_float2($0.element.x, $0.element.z) } } ?? []
            made.append((k, SCNGeometry(sources: [points], elements: [SCNGeometryElement(indices: faces, primitiveType: .triangles)]),
                         SCNGeometry(sources: [points], elements: [SCNGeometryElement(indices: lines, primitiveType: .line)]), n.quads.count / 4, dots))
        }
        DispatchQueue.main.async { [self] in
            used += 1
            refused = 0
            for k in empty { tiles.removeValue(forKey: k)?.node.removeFromParentNode(); dots[k] = nil }
            for (k, faces, lines, n, d) in made {
                let t = tiles[k]?.node ?? SCNNode()
                ScanNet.lay(hidden: faces, shown: lines, in: t)
                if t.parent == nil { node.addChildNode(t) }
                tiles[k] = (t, n)
                dots[k] = d
            }
            areaM2 = Double(tiles.values.reduce(0) { $0 + $1.squares }) * Double(volume.voxel * volume.voxel)
            wallDots = dots.values.flatMap { $0 }
        }
    }

    // MARK: what was seen, for the file

    /// For every look, the points of the finished net in view, in centimetres; room by room. Not on the main thread.
    func seen(_ done: @escaping ([[[String: Any]]]) -> Void) {
        stopped = true
        queue.async { [self] in
            let rooms = (looks.map(\.room).max() ?? -1) + 1
            var out = [[[String: Any]]](repeating: [], count: rooms)
            let cm = { (p: simd_float3) in [Int((p.x * 100).rounded()), Int((p.y * 100).rounded()), Int((p.z * 100).rounded())] }
            // at most 500 looks a room: enough for the walls, and a file that stays small
            for r in 0..<rooms {
                let own = looks.filter { $0.room == r }, step = max(1, Int((Double(own.count) / 500).rounded(.up)))
                for i in stride(from: 0, to: own.count, by: step) {
                    let v = own[i].view
                    var hits: [Int] = []
                    for y in stride(from: 4, to: v.height, by: 8) { for x in stride(from: 4, to: v.width, by: 8) {
                        let dir = simd_normalize(v.point(Float(x), Float(y), 1) - v.position)
                        if let t = volume.cast(v.position, dir, reach: 5.5) { hits += cm(v.position + dir * t) }
                    } }
                    out[r].append(["at": cm(v.position), "hits": hits])
                }
            }
            DispatchQueue.main.async { done(out.filter { !$0.isEmpty }) }
        }
    }
}
