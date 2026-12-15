// swift-tools-version: 5.9
// SCAN-25 (B3): the capture cue rules, tested on the Mac with `swift test` (the source is the app's own file, linked).
import PackageDescription

let package = Package(
    name: "CaptureCues",
    platforms: [.macOS(.v13)],
    targets: [
        .target(name: "CaptureCues"),
        .testTarget(name: "CaptureCuesTests", dependencies: ["CaptureCues"]),
        // the whole-room net without LiDAR: depth pictures scaled to metres and fused (the app's own file, linked)
        .target(name: "DepthFusion"),
        .testTarget(name: "DepthFusionTests", dependencies: ["DepthFusion"]),
    ]
)
