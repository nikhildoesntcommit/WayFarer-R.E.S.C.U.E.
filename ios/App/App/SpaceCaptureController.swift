import ARKit
import RoomPlan
import SceneKit
import UIKit

/// A doorway marked without LiDAR: its two sides at floor level.
struct MarkedDoor { var id = UUID(); var a: simd_float3; var b: simd_float3; var exit: Bool }

/// The one scan of the app. Walk round, and the net covers what has been captured (ScanNet).
///
/// With LiDAR (SCAN-23), RoomPlan measures walls, doors, windows and furniture while the net shows ARKit's mesh; rooms follow
/// one another in the same AR session, so they share one frame, and StructureBuilder joins them. Each room is worked
/// out while the next is being walked, so there is nothing to wait for between rooms.
///
/// Without LiDAR, RoomPlan does not exist: the net of the whole room is made from the camera's pictures (DepthNet), and the web
/// side works the walls out of it (src/scan/roomplan/net.ts). If the app was built without the depth model, ARKit's flat
/// surfaces are shown instead and the person puts the crosshair on each floor corner.
///
/// Either way a doorway is only certain when a person says so or walks through it: "Way out" marks one, and the walk is
/// watched (DoorMark). The web side (src/scan/roomplan/doors.ts) decides what is a door from that.
@available(iOS 17.0, *)
final class SpaceCaptureController: UIViewController, ARSCNViewDelegate, RoomCaptureSessionDelegate {
    /// called once: the capture file's text, an error, or nil when the visitor cancels
    var onFinish: ((Result<String, Error>?) -> Void)?
    var continues: String?

    private let lidar = RoomCaptureSession.isSupported
    private let arView = ARSCNView(frame: .zero)
    private let net = ScanNet()
    /// the net of the whole room without LiDAR; nil with LiDAR, or without the depth model
    private lazy var depthNet: DepthNet? = lidar ? nil : DepthNet()
    private var auto: Bool { depthNet != nil }
    private var room = 0
    private let drawn = SCNNode()
    private let map = CaptureMiniMap(frame: .zero)
    private let startedAt = Date()
    private var timer: Timer?
    private var done = false

    // with LiDAR
    private var capture: RoomCaptureSession?
    private enum After { case none, next, finish }
    private var after = After.none
    private var scanning = false
    private var building: [Task<CapturedRoom, Error>] = []
    private var rooms: [CapturedRoom] = []
    private var live: CapturedRoom?
    private var lastDrawn = Date.distantPast
    private var instruction: String?
    private var askMesh = true
    /// faults in a row, without a room seen in between: after three the scan ends with what it has
    private var faults = 0

    // without LiDAR
    private var corners: [simd_float3] = []
    private var closed: [[simd_float3]] = []
    private var doors: [MarkedDoor] = []
    private var doorSide: (at: simd_float3, exit: Bool)?
    private var floorY: Float?

    // both
    private var marks: [DoorMark] = []
    private var trail: [(t: TimeInterval, p: simd_float3)] = []
    private var pathSum = simd_float3(), pathN: Float = 0
    private var aimed: CapturedRoom.Surface?
    private var message: (text: String, until: Date)?

    private let status = UILabel()
    private let cross = UILabel()
    private lazy var cornerButton = SpaceCaptureController.button("Corner", primary: true)
    private lazy var exitButton = SpaceCaptureController.button("Way out", primary: false)
    private lazy var otherButton = SpaceCaptureController.button(lidar ? "Not a door" : "Door", primary: false)
    private lazy var undoButton = SpaceCaptureController.button("Undo", primary: false)
    private lazy var nextButton = SpaceCaptureController.button("Next room", primary: false)
    private lazy var finishButton = SpaceCaptureController.button("Finish", primary: true)
    private lazy var cancelButton = SpaceCaptureController.button("Cancel", primary: false)

    static let ink = UIColor(red: 0x0B / 255, green: 0x12 / 255, blue: 0x20 / 255, alpha: 1)
    static let paper = UIColor(red: 0xF3 / 255, green: 0xF4 / 255, blue: 0xF6 / 255, alpha: 1)
    /// how high a marked wall is drawn until the ceiling is known
    private static let panelM: Float = 2.4

    static func button(_ title: String, primary: Bool) -> UIButton {
        var c = UIButton.Configuration.plain()
        var t = AttributedString(title.uppercased())
        t.font = UIFont.systemFont(ofSize: 14, weight: .semibold)
        t.kern = 0.8
        c.attributedTitle = t
        c.baseForegroundColor = primary ? paper : ink
        c.background.backgroundColor = primary ? ink : paper
        c.background.strokeColor = ink
        c.background.strokeWidth = 2
        c.background.cornerRadius = 4
        c.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 10, bottom: 12, trailing: 10)
        c.titleLineBreakMode = .byTruncatingTail
        let b = UIButton(configuration: c)
        b.accessibilityLabel = title
        return b
    }

    // MARK: the screen

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        arView.frame = view.bounds
        arView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        arView.delegate = self
        arView.automaticallyUpdatesLighting = false
        arView.scene.rootNode.addChildNode(net.veil)
        arView.scene.rootNode.addChildNode(drawn)
        if let d = depthNet {
            net.hasMesh = true
            arView.scene.rootNode.addChildNode(d.node)
        }
        view.addSubview(arView)

        cross.text = "+"
        cross.font = UIFont.systemFont(ofSize: 44, weight: .light)
        cross.textColor = .white
        cross.shadowColor = .black
        cross.isAccessibilityElement = false
        cross.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(cross)

        status.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
        status.textColor = SpaceCaptureController.ink
        status.backgroundColor = SpaceCaptureController.paper
        status.numberOfLines = 0
        status.textAlignment = .center
        status.layer.cornerRadius = 4
        status.layer.borderWidth = 2
        status.layer.borderColor = SpaceCaptureController.ink.cgColor
        status.clipsToBounds = true

        map.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(map)

        let tools = UIStackView(arrangedSubviews: lidar ? [exitButton, otherButton] : auto ? [exitButton, otherButton, undoButton] : [cornerButton, exitButton, otherButton, undoButton])
        let bar = UIStackView(arrangedSubviews: lidar || auto ? [cancelButton, nextButton, finishButton] : [cancelButton, finishButton])
        for s in [tools, bar] { s.axis = .horizontal; s.spacing = 8; s.distribution = .fillEqually }
        let column = UIStackView(arrangedSubviews: [status, tools, bar])
        column.axis = .vertical
        column.spacing = 8
        column.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(column)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            column.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 12),
            column.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -12),
            column.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -12),
            status.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
            map.topAnchor.constraint(equalTo: safe.topAnchor, constant: 8),
            map.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -12),
            map.widthAnchor.constraint(equalToConstant: 132),
            map.heightAnchor.constraint(equalToConstant: 132),
            cross.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            cross.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])
        func on(_ b: UIButton, _ f: @escaping (SpaceCaptureController) -> Void) { b.addAction(UIAction { [weak self] _ in if let self { f(self) } }, for: .touchUpInside) }
        on(cornerButton) { $0.addCorner() }
        on(exitButton) { $0.lidar ? $0.markAimed("exit") : $0.addDoorSide(exit: true) }
        on(otherButton) { $0.lidar ? $0.markAimed("cupboard") : $0.addDoorSide(exit: false) }
        on(undoButton) { $0.undo() }
        on(nextButton) { $0.auto ? $0.nextRoom() : $0.endRoom(.next) }
        on(finishButton) { $0.finish() }
        on(cancelButton) { $0.end(nil) }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard timer == nil, !done else { return }
        UIApplication.shared.isIdleTimerDisabled = true
        if lidar {
            let c = RoomCaptureSession(arSession: arView.session)
            c.delegate = self
            capture = c
            startRoom()
        } else {
            let c = ARWorldTrackingConfiguration()
            c.planeDetection = [.horizontal, .vertical]
            arView.session.run(c, options: [.resetTracking, .removeExistingAnchors])
        }
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.tick() }
    }

    private func say(_ text: String, seconds: TimeInterval = 3) { message = (text, Date().addingTimeInterval(seconds)) }

    // MARK: the net (SceneKit's render thread)

    func renderer(_ renderer: SCNSceneRenderer, didAdd node: SCNNode, for anchor: ARAnchor) { net.draw(anchor, in: node) }
    func renderer(_ renderer: SCNSceneRenderer, didUpdate node: SCNNode, for anchor: ARAnchor) { net.draw(anchor, in: node) }
    func renderer(_ renderer: SCNSceneRenderer, updateAtTime time: TimeInterval) {
        if let p = renderer.pointOfView { net.veil.simdPosition = p.simdWorldPosition }
    }

    // MARK: ten times a second

    private func tick() {
        guard !done, let frame = arView.session.currentFrame else { return }
        let cam = frame.camera.transform
        let p = simd_make_float3(cam.columns.3), forward = -simd_make_float3(cam.columns.2)
        let before = trail.last?.p
        trail.append((frame.timestamp, p))
        trail.removeAll { frame.timestamp - $0.t > 0.5 }
        pathSum += p
        pathN += 1
        var speed: Double?
        if let first = trail.first, frame.timestamp - first.t > 0.2 { speed = Double(simd_distance(first.p, p)) / (frame.timestamp - first.t) }

        var nearest: Double?
        if lidar {
            let all = allRooms
            aimed = nil
            var best = Float(8)
            for d in all.flatMap({ $0.doors + $0.openings }) {
                let inv = d.transform.inverse
                let o = inv * simd_float4(p, 1), f = inv * simd_float4(forward, 0)
                let w = d.dimensions.x / 2, h = d.dimensions.y / 2
                if abs(f.z) > 1e-4 {
                    let t = -o.z / f.z
                    if t > 0, t < best, abs(o.x + t * f.x) < w + 0.15, abs(o.y + t * f.y) < h + 0.15 { best = t; aimed = d }
                }
                // the phone went from one side of the doorway to the other, between its posts
                if let before {
                    let q = inv * simd_float4(before, 1)
                    if q.z * o.z < 0, abs(o.x) < w + 0.05, abs(o.y) < h + 0.3, abs(q.z) + abs(o.z) < 1 { mark("walked", simd_make_float3(d.transform.columns.3)) }
                }
            }
            for w in all.flatMap(\.walls) {
                let o = w.transform.inverse * simd_float4(p, 1)
                let dx = max(0, abs(o.x) - w.dimensions.x / 2)
                nearest = min(nearest ?? .infinity, Double(hypot(dx, o.z)))
            }
        } else {
            findFloor(frame)
            if case .limited(let why) = frame.camera.trackingState {
                instruction = why == .excessiveMotion ? "slowDown" : why == .insufficientFeatures ? "lowTexture" : nil
            } else { instruction = nil }
            let held = view.window?.windowScene?.interfaceOrientation ?? .portrait
            depthNet?.take(frame, room: room, turn: held == .landscapeRight ? .none : held == .landscapeLeft ? .half : .quarter, floorY: floorY)
            if let d = depthNet, d.refused > 25 { instruction = "lowTexture" }
        }
        let area = lidar ? lidarArea : 0
        let cue = CaptureCues.cues(CueInput(instruction: instruction, speedMps: speed, nearestWallM: nearest, lightEstimate: (frame.lightEstimate?.ambientIntensity).map(Double.init), areaM2: area)).first
        show(cue)
        drawMap(p, atan2(forward.z, forward.x))
    }

    private var lidarArea: Double { rooms.reduce(0) { $0 + Double($1.floors.map { SpaceCaptureExport.area(SpaceCaptureExport.outline($0)) }.max() ?? 0) } }
    private var allRooms: [CapturedRoom] { rooms + (live.map { [$0] } ?? []) }

    private func show(_ cue: Cue?) {
        exitButton.isEnabled = lidar ? aimed != nil : true
        otherButton.isEnabled = exitButton.isEnabled
        exitButton.alpha = exitButton.isEnabled ? 1 : 0.45
        otherButton.alpha = exitButton.alpha
        undoButton.isEnabled = !corners.isEmpty || !closed.isEmpty || !doors.isEmpty || doorSide != nil
        if after == .finish { return }
        if let m = message, m.until > Date() { status.text = m.text; return }
        if let cue { status.text = CaptureCues.text(cue); return }
        if lidar {
            if let d = aimed {
                let kind = marks.last { $0.kind != "walked" && near($0, d) }?.kind
                status.text = kind == "exit" ? "Marked as a way out." : kind == "cupboard" ? "Marked as not a door." : "A doorway? Press Way out if it leads outside, Not a door if it is a cupboard."
            } else {
                status.text = "Walk round until no blue is left on the walls. Walk through doorways where you can."
            }
        } else if floorY == nil {
            status.text = "Point the phone at the floor and move it slowly from side to side."
        } else if let s = doorSide {
            status.text = "Now put the + on the other foot of the \(s.exit ? "way out" : "door")."
        } else if let d = depthNet {
            status.text = d.areaM2 < 8 ? "Turn slowly and let the net cover the walls, from floor to ceiling." : "Walk round until no blue is left. Open doors, and press Way out at each one that leads outside. Next room as you go through a doorway."
        } else if corners.count >= 3 {
            status.text = "Corner \(corners.count + 1), or come back to the first corner to close the room."
        } else {
            status.text = corners.isEmpty && !closed.isEmpty ? "Room closed. Mark its doorways, start the next room, or finish." : "Put the + where two walls meet the floor, and press Corner. Go round the room."
        }
    }

    // MARK: marking doorways with LiDAR

    private func near(_ m: DoorMark, _ d: CapturedRoom.Surface) -> Bool { simd_distance(m.at, simd_make_float3(d.transform.columns.3)) < 0.5 }

    private func mark(_ kind: String, _ at: simd_float3) {
        marks.removeAll { simd_distance($0.at, at) < 0.5 && ($0.kind == kind || (kind != "walked" && $0.kind != "walked")) }
        marks.append(DoorMark(kind: kind, at: at))
    }

    private func markAimed(_ kind: String) {
        guard let d = aimed else { return }
        mark(kind, simd_make_float3(d.transform.columns.3))
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        drawRooms()
    }

    // MARK: RoomPlan

    private func startRoom() {
        live = nil
        after = .none
        scanning = true
        capture?.run(configuration: RoomCaptureSession.Configuration())
    }

    private func endRoom(_ then: After) {
        guard scanning else { return }
        after = then
        scanning = false
        nextButton.isEnabled = false
        // the AR session keeps running, so that the next room is in the same frame
        capture?.stop(pauseARSession: false)
    }

    func captureSession(_ session: RoomCaptureSession, didStartWith configuration: RoomCaptureSession.Configuration) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self, !self.done else { return }
            self.nextButton.isEnabled = true
            // the net needs ARKit's mesh: ask for it if RoomPlan's own configuration did not
            guard self.askMesh, self.scanning, let c = self.arView.session.configuration as? ARWorldTrackingConfiguration, c.sceneReconstruction.isEmpty,
                  ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) else { return }
            c.sceneReconstruction = .mesh
            self.arView.session.run(c)
        }
    }

    func captureSession(_ session: RoomCaptureSession, didUpdate room: CapturedRoom) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.scanning else { return }
            self.live = room
            self.faults = 0
            if Date().timeIntervalSince(self.lastDrawn) > 0.25 { self.drawRooms() }
        }
    }

    func captureSession(_ session: RoomCaptureSession, didProvide instruction: RoomCaptureSession.Instruction) {
        let name: String
        switch instruction {
        case .moveCloseToWall: name = "moveCloseToWall"
        case .moveAwayFromWall: name = "moveAwayFromWall"
        case .slowDown: name = "slowDown"
        case .turnOnLight: name = "turnOnLight"
        case .lowTexture: name = "lowTexture"
        default: name = "normal"
        }
        DispatchQueue.main.async { [weak self] in self?.instruction = name }
    }

    func captureSession(_ session: RoomCaptureSession, didEndWith data: CapturedRoomData, error: Error?) {
        DispatchQueue.main.async { [weak self] in
            guard let self, !self.done else { return }
            let then = self.after
            if let e = error as? RoomCaptureSession.CaptureError, e == .invalidARConfiguration, self.askMesh {
                // RoomPlan did not accept the mesh: scan without it, the net then lies on the surfaces found
                self.askMesh = false
                self.startRoom()
                return
            }
            if let error {
                self.scanning = false
                self.faults += 1
                self.say("The scan stopped: \(error.localizedDescription)", seconds: 6)
            }
            // what was seen before a fault is still worth building; too little data fails in the builder and is left out
            self.building.append(Task { try await RoomBuilder(options: [.beautifyObjects]).capturedRoom(from: data) })
            if then == .finish || self.faults >= 3 { self.build() } else {
                let room = self.building.last!
                Task { @MainActor in
                    if let r = try? await room.value { self.rooms.append(r); self.drawRooms() }
                    else { self.say("That room was too little to measure. Scan it again.", seconds: 5) }
                }
                self.startRoom()
            }
        }
    }

    // MARK: finishing

    private func finish() {
        if lidar {
            after = .finish
            status.text = "Making the plan…"
            for b in [nextButton, finishButton, exitButton, otherButton] { b.isEnabled = false }
            if scanning { scanning = false; capture?.stop(pauseARSession: false) } else { build() }
            return
        }
        if let d = depthNet {
            guard d.areaM2 >= 8 else { say("Not enough yet: let the net cover the walls of the room.", seconds: 5); return }
            after = .finish
            status.text = "Making the plan…"
            for b in [nextButton, finishButton, exitButton, otherButton, undoButton] { b.isEnabled = false }
            let planes = (arView.session.currentFrame?.anchors ?? []).compactMap { $0 as? ARPlaneAnchor }
            d.seen { [weak self] rooms in
                guard let self else { return }
                self.end(Result { try SpaceCaptureExport.net(rooms, planes: planes, floorY: self.floorY, doors: self.doors, capturedAt: self.startedAt) })
            }
            return
        }
        if corners.count >= 3 { closed.append(corners); corners = [] }
        let planes = (arView.session.currentFrame?.anchors ?? []).compactMap { $0 as? ARPlaneAnchor }
        guard let y = floorY, !closed.isEmpty || planes.filter({ $0.alignment == .vertical }).count >= 3 else {
            say("Not enough yet: mark at least three corners of the room.", seconds: 5)
            return
        }
        end(Result { try SpaceCaptureExport.planes(planes, floorY: y, rooms: closed, doors: doors, capturedAt: startedAt) })
    }

    /// without LiDAR: what is seen from now on belongs to the next room
    private func nextRoom() {
        room += 1
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        say("Room \(room + 1). Walk round it as before.")
    }

    private func build() {
        let tasks = building, startedAt = self.startedAt, continues = self.continues, marks = self.marks
        let meshes = (arView.session.currentFrame?.anchors ?? []).compactMap { $0 as? ARMeshAnchor }
        let middle = pathN > 0 ? pathSum / pathN : simd_float3()
        Task { @MainActor in
            var made: [CapturedRoom] = []
            var failure: Error?
            for t in tasks { do { made.append(try await t.value) } catch { failure = error } }
            guard !made.isEmpty else { self.end(failure.map { .failure($0) }); return }
            let joined = try? await StructureBuilder(options: [.beautifyObjects]).capturedStructure(from: made)
            let elements = joined.map(SpaceCaptureExport.Elements.init) ?? SpaceCaptureExport.Elements(made)
            self.end(Result {
                try SpaceCaptureExport.json(rooms: joined?.rooms ?? made, elements: elements, marks: marks, beyond: { SpaceCaptureController.beyond($0, meshes, from: middle) }, capturedAt: startedAt, continues: continues)
            })
        }
    }

    /// How far the mesh reaches behind a doorway, on the side away from the walk: a room or the open air behind an open
    /// door, half a metre behind a cupboard's. Nil when nothing was seen through it (it was shut).
    static func beyond(_ d: CapturedRoom.Surface, _ meshes: [ARMeshAnchor], from middle: simd_float3) -> Float? {
        let inv = d.transform.inverse
        let side: Float = (inv * simd_float4(middle, 1)).z > 0 ? -1 : 1
        let w = d.dimensions.x / 2 - 0.1, h = d.dimensions.y / 2 - 0.1
        var depths: [Float] = []
        for m in meshes {
            let toDoor = inv * m.transform
            let v = m.geometry.vertices
            let base = v.buffer.contents().advanced(by: v.offset)
            for i in 0..<v.count {
                let f = base.advanced(by: i * v.stride).assumingMemoryBound(to: Float.self)
                let q = toDoor * simd_float4(f[0], f[1], f[2], 1)
                let z = q.z * side
                if z > 0.15, z < 6, abs(q.x) < w, abs(q.y) < h { depths.append(z) }
            }
        }
        guard depths.count >= 40 else { return nil }
        depths.sort()
        return depths[Int(Double(depths.count) * 0.9)]
    }

    func end(_ result: Result<String, Error>?) {
        guard !done else { return }
        done = true
        timer?.invalidate()
        UIApplication.shared.isIdleTimerDisabled = false
        if scanning { capture?.stop() }
        depthNet?.stop()
        arView.session.pause()
        onFinish?(result)
    }

    // MARK: marking corners and doorways without LiDAR

    /// the floor: the largest level surface ARKit calls floor, else the lowest large one
    private func findFloor(_ frame: ARFrame) {
        let level = frame.anchors.compactMap { $0 as? ARPlaneAnchor }.filter { $0.alignment == .horizontal && $0.planeExtent.width * $0.planeExtent.height > 0.3 }
        let size = { (p: ARPlaneAnchor) in p.planeExtent.width * p.planeExtent.height }
        let y = { (p: ARPlaneAnchor) in (p.transform * simd_float4(p.center, 1)).y }
        let below = level.filter { y($0) < frame.camera.transform.columns.3.y - 0.5 }
        if let f = below.filter({ $0.classification == .floor }).max(by: { size($0) < size($1) }) ?? below.min(by: { y($0) < y($1) }) { floorY = y(f) }
    }

    /// where the crosshair meets the floor
    private func aim() -> simd_float3? {
        guard let y = floorY, let cam = arView.session.currentFrame?.camera.transform else { return nil }
        let p = simd_make_float3(cam.columns.3), f = -simd_make_float3(cam.columns.2)
        guard f.y < -0.05 else { return nil }
        let t = (y - p.y) / f.y
        return t > 0 && t < 12 ? p + f * t : nil
    }

    private func aimOrSay() -> simd_float3? {
        if floorY == nil { say("The floor has not been found yet: point at it and move slowly."); return nil }
        guard let a = aim() else { say("Point the + at the floor, where the wall meets it."); return nil }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        return a
    }

    private func addCorner() {
        doorSide = nil
        guard let a = aimOrSay() else { return }
        if corners.count >= 3, let first = corners.first, simd_distance(first, a) < 0.35 {
            closed.append(corners)
            corners = []
        } else if let last = corners.last, simd_distance(last, a) < 0.1 {
            say("That corner is already marked. Go on to the next one.")
        } else { corners.append(a) }
        drawMarked()
    }

    private func addDoorSide(exit: Bool) {
        guard let a = aimOrSay() else { return }
        if let s = doorSide, s.exit == exit {
            let w = simd_distance(s.at, a)
            if w < 0.4 || w > 6 { say("A doorway \(String(format: "%.1f", w)) m wide? Mark its two feet again."); doorSide = nil } else {
                doors.append(MarkedDoor(a: s.at, b: a, exit: exit))
                doorSide = nil
                say(String(format: "%@, %.2f m wide.", exit ? "Way out" : "Door", w))
            }
        } else { doorSide = (a, exit) }
        drawMarked()
    }

    private func undo() {
        if doorSide != nil { doorSide = nil } else if !corners.isEmpty { corners.removeLast() } else if !doors.isEmpty { doors.removeLast() } else if let last = closed.popLast() { corners = last }
        drawMarked()
    }

    // MARK: drawing over the camera picture

    private func clearDrawn() { drawn.childNodes.forEach { $0.removeFromParentNode() } }

    private func doorKind(_ d: CapturedRoom.Surface) -> String? { marks.last { $0.kind != "walked" && near($0, d) }?.kind }

    private func drawRooms() {
        lastDrawn = Date()
        clearDrawn()
        let add = { (n: [SCNNode]) in n.forEach { self.drawn.addChildNode($0) } }
        for r in allRooms {
            for w in r.walls { add(ScanNet.outline(w.transform, w: w.dimensions.x, h: w.dimensions.y, colour: .white)) }
            for w in r.windows { add(ScanNet.outline(w.transform, w: w.dimensions.x, h: w.dimensions.y, colour: UIColor(cgColor: ScanNetColours.window), thickness: 0.02)) }
            for d in r.doors + r.openings where doorKind(d) != "cupboard" {
                add(ScanNet.outline(d.transform, w: d.dimensions.x, h: d.dimensions.y, colour: doorKind(d) == "exit" ? CaptureMiniMap.brass : .lightGray, thickness: 0.03))
            }
            for o in r.objects { drawn.addChildNode(ScanNet.block(o.transform, size: o.dimensions)) }
        }
    }

    private func drawMarked() {
        clearDrawn()
        for (k, c) in (closed + [corners]).enumerated() {
            let isClosed = k < closed.count
            for i in c.indices {
                drawn.addChildNode(ScanNet.bar(c[i], c[i] + simd_float3(0, SpaceCaptureController.panelM, 0), colour: .white, thickness: 0.02))
                if i + 1 < c.count || isClosed {
                    let b = c[(i + 1) % c.count]
                    drawn.addChildNode(ScanNet.panel(c[i], b, height: SpaceCaptureController.panelM))
                    drawn.addChildNode(ScanNet.bar(c[i], b, colour: .white, thickness: 0.02))
                }
            }
        }
        for d in doors { drawn.addChildNode(ScanNet.panel(d.a, d.b, height: 2.05, colour: d.exit ? CaptureMiniMap.brass : .lightGray)) }
        if let s = doorSide { drawn.addChildNode(ScanNet.bar(s.at, s.at + simd_float3(0, 2.05, 0), colour: CaptureMiniMap.brass, thickness: 0.03)) }
    }

    private func drawMap(_ p: simd_float3, _ heading: Float) {
        let flat = { (q: simd_float3) in simd_float2(q.x, q.z) }
        var lines: [CaptureMiniMap.Line] = []
        map.blocks = []
        func add(_ s: CapturedRoom.Surface, _ k: CaptureMiniMap.Kind) {
            let w = s.dimensions.x / 2
            lines.append(.init(a: flat(simd_make_float3(s.transform * simd_float4(-w, 0, 0, 1))), b: flat(simd_make_float3(s.transform * simd_float4(w, 0, 0, 1))), kind: k))
        }
        for r in allRooms {
            r.walls.forEach { add($0, .wall) }
            r.windows.forEach { add($0, .window) }
            for d in r.doors + r.openings where doorKind(d) != "cupboard" { add(d, doorKind(d) == "exit" ? .exit : .door) }
            for o in r.objects {
                let w = o.dimensions.x / 2, d = o.dimensions.z / 2
                map.blocks.append([(-w, -d), (w, -d), (w, d), (-w, d)].map { flat(simd_make_float3(o.transform * simd_float4($0.0, 0, $0.1, 1))) })
            }
        }
        for (k, c) in (closed + [corners]).enumerated() where c.count > 1 {
            for i in c.indices where i + 1 < c.count || k < closed.count { lines.append(.init(a: flat(c[i]), b: flat(c[(i + 1) % c.count]), kind: .wall)) }
        }
        for d in doors { lines.append(.init(a: flat(d.a), b: flat(d.b), kind: d.exit ? .exit : .door)) }
        map.lines = lines
        map.dots = depthNet?.wallDots ?? []
        map.phone = (flat(p), heading)
        map.setNeedsDisplay()
    }
}
