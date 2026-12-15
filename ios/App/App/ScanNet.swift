import ARKit
import SceneKit
import UIKit

/// The net of the Space scan. A blue grid hangs over everything not captured yet; where the phone has captured a
/// surface the grid clears and a white net lies on it. With LiDAR the net is ARKit's mesh of the room; without it, the net
/// made from the camera's pictures (DepthNet), or failing that the flat surfaces ARKit finds.
///
/// How it clears: each captured surface is drawn twice, once invisibly but into the depth buffer, once as white lines.
/// The blue grid is a sphere round the phone, drawn last and only where nothing nearer is in the depth buffer.
@available(iOS 17.0, *)
final class ScanNet {
    static let blue = UIColor(red: 0x1D / 255, green: 0x5F / 255, blue: 0xE0 / 255, alpha: 1)
    static let gridStepM: CGFloat = 0.25

    let veil: SCNNode
    /// once there is a net of the whole room (LiDAR's, or DepthNet's), planes are not drawn as well
    var hasMesh = false

    init() {
        let s = SCNSphere(radius: 40)
        s.segmentCount = 24
        let m = ScanNet.material(ScanNet.grid(fill: ScanNet.blue.withAlphaComponent(0.26), line: ScanNet.blue.withAlphaComponent(0.75)))
        m.diffuse.contentsTransform = SCNMatrix4MakeScale(72, 36, 1)
        m.isDoubleSided = true
        m.writesToDepthBuffer = false
        s.firstMaterial = m
        veil = SCNNode(geometry: s)
        veil.renderingOrder = 100
    }

    /// Draw (again) the net of one anchor into `node`. Called on SceneKit's render thread.
    func draw(_ anchor: ARAnchor, in node: SCNNode) {
        if let mesh = anchor as? ARMeshAnchor {
            hasMesh = true
            guard let g = ScanNet.geometry(mesh.geometry) else { return }
            ScanNet.set(node, hidden: g, shown: g.copy() as! SCNGeometry, net: {
                let m = SCNMaterial()
                m.lightingModel = .constant
                m.diffuse.contents = UIColor.white.withAlphaComponent(0.5)
                m.fillMode = .lines
                m.writesToDepthBuffer = false
                return m
            }())
        } else if let plane = anchor as? ARPlaneAnchor, !hasMesh {
            let g = ScanNet.geometry(plane.geometry)
            let m = ScanNet.material(ScanNet.whiteGrid)
            m.writesToDepthBuffer = false
            m.isDoubleSided = true
            ScanNet.set(node, hidden: g, shown: g.copy() as! SCNGeometry, net: m)
        } else if anchor is ARPlaneAnchor {
            node.childNodes.forEach { $0.removeFromParentNode() }
        }
    }

    /// a piece of net: its surface, which clears the blue, and its lines
    static func lay(hidden: SCNGeometry, shown: SCNGeometry, in node: SCNNode) { set(node, hidden: hidden, shown: shown, net: lines) }
    private static let lines: SCNMaterial = {
        let m = SCNMaterial()
        m.lightingModel = .constant
        m.diffuse.contents = UIColor.white.withAlphaComponent(0.75)
        m.writesToDepthBuffer = false
        return m
    }()

    private static func set(_ node: SCNNode, hidden: SCNGeometry, shown: SCNGeometry, net: SCNMaterial) {
        let cut = SCNMaterial()
        cut.lightingModel = .constant
        cut.colorBufferWriteMask = []
        cut.isDoubleSided = true
        hidden.materials = [cut]
        shown.materials = [net]
        let a = SCNNode(geometry: hidden), b = SCNNode(geometry: shown)
        a.renderingOrder = -10
        b.renderingOrder = 5
        node.childNodes.forEach { $0.removeFromParentNode() }
        node.addChildNode(a)
        node.addChildNode(b)
    }

    static let whiteGrid = grid(fill: UIColor.white.withAlphaComponent(0.05), line: UIColor.white.withAlphaComponent(0.85))

    static func grid(fill: UIColor, line: UIColor) -> UIImage {
        let side: CGFloat = 64
        let f = UIGraphicsImageRendererFormat()
        f.scale = 1
        f.opaque = false
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: f).image { c in
            fill.setFill()
            c.fill(CGRect(x: 0, y: 0, width: side, height: side))
            line.setFill()
            c.fill(CGRect(x: 0, y: 0, width: side, height: 3))
            c.fill(CGRect(x: 0, y: 0, width: 3, height: side))
        }
    }

    static func material(_ image: UIImage) -> SCNMaterial {
        let m = SCNMaterial()
        m.lightingModel = .constant
        m.diffuse.contents = image
        m.diffuse.wrapS = .repeat
        m.diffuse.wrapT = .repeat
        m.diffuse.mipFilter = .linear
        return m
    }

    /// the LiDAR mesh, copied (ARKit reuses its buffers)
    private static func geometry(_ g: ARMeshGeometry) -> SCNGeometry? {
        guard g.vertices.count > 0, g.faces.count > 0 else { return nil }
        let v = g.vertices, f = g.faces
        let vData = Data(bytes: v.buffer.contents().advanced(by: v.offset), count: v.stride * v.count)
        let fData = Data(bytes: f.buffer.contents(), count: f.count * f.indexCountPerPrimitive * f.bytesPerIndex)
        let source = SCNGeometrySource(data: vData, semantic: .vertex, vectorCount: v.count, usesFloatComponents: true, componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 0, dataStride: v.stride)
        let element = SCNGeometryElement(data: fData, primitiveType: .triangles, primitiveCount: f.count, bytesPerIndex: f.bytesPerIndex)
        return SCNGeometry(sources: [source], elements: [element])
    }

    /// a found surface, with the grid laid on it at `gridStepM`
    private static func geometry(_ g: ARPlaneGeometry) -> SCNGeometry {
        let v = g.vertices.map { SCNVector3($0.x, $0.y, $0.z) }
        let uv = g.vertices.map { CGPoint(x: CGFloat($0.x) / gridStepM, y: CGFloat($0.z) / gridStepM) }
        return SCNGeometry(sources: [SCNGeometrySource(vertices: v), SCNGeometrySource(textureCoordinates: uv)], elements: [SCNGeometryElement(indices: g.triangleIndices, primitiveType: .triangles)])
    }

    /// an upright panel from a to b, `height` high, with the white net on it: a wall the person has marked
    static func panel(_ a: simd_float3, _ b: simd_float3, height: Float, colour: UIColor = .white) -> SCNNode {
        let w = CGFloat(simd_distance(a, b)), h = CGFloat(height)
        let p = SCNPlane(width: max(w, 0.01), height: h)
        let m = material(colour == .white ? whiteGrid : grid(fill: colour.withAlphaComponent(0.35), line: colour))
        m.diffuse.contentsTransform = SCNMatrix4MakeScale(Float(w / gridStepM), Float(h / gridStepM), 1)
        m.isDoubleSided = true
        m.writesToDepthBuffer = false
        p.firstMaterial = m
        let n = SCNNode(geometry: p)
        n.simdPosition = (a + b) / 2 + simd_float3(0, height / 2, 0)
        n.eulerAngles.y = -atan2(b.z - a.z, b.x - a.x)
        n.renderingOrder = 110
        return n
    }

    /// a straight bar from a to b: the white outlines, thick enough to be seen across a room
    static func bar(_ a: simd_float3, _ b: simd_float3, colour: UIColor, thickness: CGFloat = 0.015) -> SCNNode {
        let l = simd_distance(a, b)
        let c = SCNCylinder(radius: thickness / 2, height: CGFloat(max(l, 0.001)))
        c.radialSegmentCount = 6
        let m = SCNMaterial()
        m.lightingModel = .constant
        m.diffuse.contents = colour
        m.readsFromDepthBuffer = false
        c.firstMaterial = m
        let n = SCNNode(geometry: c)
        n.simdPosition = (a + b) / 2
        if l > 0.001 { n.simdOrientation = simd_quatf(from: simd_float3(0, 1, 0), to: (b - a) / l) }
        n.renderingOrder = 120
        return n
    }

    /// the outline of a w x h rectangle standing at `t` (a wall, door or window)
    static func outline(_ t: simd_float4x4, w: Float, h: Float, colour: UIColor, thickness: CGFloat = 0.015) -> [SCNNode] {
        let c = [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)].map { p -> simd_float3 in
            let q = t * simd_float4(p.0, p.1, 0, 1)
            return simd_float3(q.x, q.y, q.z)
        }
        return (0..<4).map { bar(c[$0], c[($0 + 1) % 4], colour: colour, thickness: thickness) }
    }

    /// a rough block: furniture is shown, and kept, only as a box of its size
    static func block(_ t: simd_float4x4, size: simd_float3) -> SCNNode {
        let b = SCNBox(width: CGFloat(size.x), height: CGFloat(size.y), length: CGFloat(size.z), chamferRadius: 0)
        let m = SCNMaterial()
        m.lightingModel = .constant
        m.diffuse.contents = UIColor.white.withAlphaComponent(0.28)
        m.writesToDepthBuffer = false
        b.firstMaterial = m
        let n = SCNNode(geometry: b)
        n.simdTransform = t
        n.renderingOrder = 105
        return n
    }
}
