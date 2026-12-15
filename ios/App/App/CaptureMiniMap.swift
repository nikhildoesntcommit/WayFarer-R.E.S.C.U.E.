import simd
import UIKit

/// The plan so far, seen from above, in the corner of the Space scan: walls, doors, ways out, furniture blocks and the phone.
final class CaptureMiniMap: UIView {
    struct Line { var a: simd_float2; var b: simd_float2; var kind: Kind }
    enum Kind { case wall, door, exit, window }
    var lines: [Line] = []
    var blocks: [[simd_float2]] = []
    /// upright parts of the net, where walls are not yet worked out
    var dots: [simd_float2] = []
    var phone: (at: simd_float2, heading: Float)?
    private let ink = UIColor(red: 0x0B / 255, green: 0x12 / 255, blue: 0x20 / 255, alpha: 1)
    static let brass = UIColor(red: 0xE0 / 255, green: 0x9A / 255, blue: 0x1C / 255, alpha: 1)

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = UIColor(white: 1, alpha: 0.88)
        layer.cornerRadius = 4
        layer.borderWidth = 2
        layer.borderColor = ink.cgColor
        clipsToBounds = true
        isAccessibilityElement = true
        accessibilityLabel = "The plan so far, from above"
    }
    required init?(coder: NSCoder) { super.init(coder: coder) }

    override func draw(_ rect: CGRect) {
        guard let c = UIGraphicsGetCurrentContext() else { return }
        var pts = lines.flatMap { [$0.a, $0.b] } + blocks.flatMap { $0 } + dots
        if let p = phone { pts.append(p.at) }
        guard let first = pts.first else { return }
        var lo = first, hi = first
        for p in pts { lo = simd_min(lo, p); hi = simd_max(hi, p) }
        let span = max(hi.x - lo.x, hi.y - lo.y, 3)
        let k = (min(bounds.width, bounds.height) - 16) / CGFloat(span)
        let mid = (lo + hi) / 2
        let at = { (p: simd_float2) in CGPoint(x: self.bounds.midX + CGFloat(p.x - mid.x) * k, y: self.bounds.midY + CGFloat(p.y - mid.y) * k) }
        for b in blocks where b.count > 2 {
            c.beginPath()
            c.addLines(between: b.map(at))
            c.closePath()
            c.setFillColor(ink.withAlphaComponent(0.18).cgColor)
            c.fillPath()
        }
        c.setFillColor(ink.cgColor)
        for d in dots { let q = at(d); c.fill(CGRect(x: q.x - 1, y: q.y - 1, width: 2, height: 2)) }
        for kind in [Kind.wall, .window, .door, .exit] {
            for l in lines where l.kind == kind {
                c.setStrokeColor(kind == .wall ? ink.cgColor : kind == .window ? ScanNetColours.window : kind == .door ? UIColor.gray.cgColor : CaptureMiniMap.brass.cgColor)
                c.setLineWidth(kind == .wall ? 3 : 5)
                c.move(to: at(l.a))
                c.addLine(to: at(l.b))
                c.strokePath()
            }
        }
        if let p = phone {
            let o = at(p.at)
            c.setFillColor(UIColor.systemBlue.cgColor)
            c.fillEllipse(in: CGRect(x: o.x - 4, y: o.y - 4, width: 8, height: 8))
            c.setStrokeColor(UIColor.systemBlue.cgColor)
            c.setLineWidth(2)
            c.move(to: o)
            c.addLine(to: CGPoint(x: o.x + CGFloat(cos(p.heading)) * 12, y: o.y + CGFloat(sin(p.heading)) * 12))
            c.strokePath()
        }
    }
}

enum ScanNetColours { static let window = UIColor(red: 0x4F / 255, green: 0x8F / 255, blue: 0xE0 / 255, alpha: 1).cgColor }
