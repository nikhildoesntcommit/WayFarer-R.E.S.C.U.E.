import ARKit
import RoomPlan
import UIKit

/// SCAN-23. The Space capture screen: RoomPlan's own capture view, one room after another in the same AR session, so
/// that the rooms share one frame; then StructureBuilder merges them into one structure. Colours and wording follow the
/// web app (src/theme.ts, the .btn style): ink on paper, small capitals.
@available(iOS 17.0, *)
final class SpaceCaptureController: UIViewController, RoomCaptureViewDelegate {
    /// called once: the capture file's text, an error, or nil when the visitor cancels
    var onFinish: ((Result<String, Error>?) -> Void)?
    var continues: String?

    let arSession = ARSession()
    private(set) var captureView: RoomCaptureView!
    private(set) var rooms: [CapturedRoom] = []
    private var scanning = false
    private var finishing = false
    private var done = false
    private let startedAt = Date()

    private let status = UILabel()
    private let roomDone = SpaceCaptureController.button("Room done", primary: true)
    private let nextRoom = SpaceCaptureController.button("Scan next room", primary: false)
    private let finish = SpaceCaptureController.button("Finish", primary: true)
    private let cancel = SpaceCaptureController.button("Cancel", primary: false)

    static let ink = UIColor(red: 0x0B / 255, green: 0x12 / 255, blue: 0x20 / 255, alpha: 1)
    static let paper = UIColor(red: 0xF3 / 255, green: 0xF4 / 255, blue: 0xF6 / 255, alpha: 1)

    init() { super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { super.init(coder: coder) }

    static func button(_ title: String, primary: Bool) -> UIButton {
        var c = UIButton.Configuration.plain()
        var t = AttributedString(title.uppercased())
        t.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
        t.kern = 1.2
        c.attributedTitle = t
        c.baseForegroundColor = primary ? paper : ink
        c.background.backgroundColor = primary ? ink : paper
        c.background.strokeColor = ink
        c.background.strokeWidth = 2
        c.background.cornerRadius = 4
        c.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16)
        let b = UIButton(configuration: c)
        b.accessibilityLabel = title
        return b
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        captureView = RoomCaptureView(frame: view.bounds, arSession: arSession)
        captureView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        captureView.delegate = self
        view.addSubview(captureView)

        status.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
        status.textColor = SpaceCaptureController.ink
        status.backgroundColor = SpaceCaptureController.paper
        status.numberOfLines = 0
        status.textAlignment = .center
        status.layer.cornerRadius = 4
        status.layer.borderWidth = 2
        status.layer.borderColor = SpaceCaptureController.ink.cgColor
        status.clipsToBounds = true

        let bar = UIStackView(arrangedSubviews: [cancel, nextRoom, roomDone, finish])
        bar.axis = .horizontal
        bar.spacing = 8
        bar.distribution = .fillProportionally
        let column = UIStackView(arrangedSubviews: [status, bar])
        column.axis = .vertical
        column.spacing = 8
        column.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(column)
        NSLayoutConstraint.activate([
            column.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 12),
            column.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -12),
            column.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12),
            status.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
        ])
        roomDone.addAction(UIAction { [weak self] _ in self?.endRoom() }, for: .touchUpInside)
        nextRoom.addAction(UIAction { [weak self] _ in self?.startRoom() }, for: .touchUpInside)
        finish.addAction(UIAction { [weak self] _ in self?.finishTapped() }, for: .touchUpInside)
        cancel.addAction(UIAction { [weak self] _ in self?.end(nil) }, for: .touchUpInside)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if rooms.isEmpty && !scanning { startRoom() }
    }

    func startRoom() {
        captureView.captureSession.run(configuration: RoomCaptureSession.Configuration())
        scanning = true
        update()
    }

    func endRoom() {
        guard scanning else { return }
        scanning = false
        // keep the AR session running, so that the next room is in the same frame
        captureView.captureSession.stop(pauseARSession: false)
        status.text = "Processing the room…"
        update(busy: true)
    }

    private func finishTapped() {
        if scanning {
            finishing = true
            scanning = false
            captureView.captureSession.stop(pauseARSession: false)
            update(busy: true)
        } else {
            build()
        }
    }

    private func update(busy: Bool = false) {
        let n = rooms.count
        roomDone.isHidden = !scanning
        nextRoom.isHidden = scanning || busy || n == 0
        finish.isHidden = busy || (!scanning && n == 0)
        if busy { return }
        status.text = scanning
            ? "Room \(n + 1): walk slowly round the room, pointing the phone at every wall, door and window. Press Room done when the outline is complete."
            : "\(n) room\(n == 1 ? "" : "s") captured. Walk through a door into the next room and scan it, or finish."
    }

    // MARK: RoomCaptureViewDelegate

    func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool { error == nil }

    func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
        if let error {
            status.text = "That room could not be processed (\(error.localizedDescription)). Scan it again."
            update()
            return
        }
        rooms.append(processedResult)
        roomCaptured(processedResult)
        if finishing { build() } else { update() }
    }

    /// a room has been added (B4 keeps the rooms and the world map from here)
    func roomCaptured(_ room: CapturedRoom) {}

    private func build() {
        guard !rooms.isEmpty else { end(nil); return }
        status.text = "Joining \(rooms.count) room\(rooms.count == 1 ? "" : "s")…"
        update(busy: true)
        let rooms = self.rooms, startedAt = self.startedAt, continues = self.continues
        Task { @MainActor in
            do {
                let structure = try await StructureBuilder(options: [.beautifyObjects]).capturedStructure(from: rooms)
                self.end(.success(try SpaceCaptureExport.json(structure, capturedAt: startedAt, continues: continues)))
            } catch {
                self.end(.failure(error))
            }
        }
    }

    func end(_ result: Result<String, Error>?) {
        guard !done else { return }
        done = true
        if scanning { captureView.captureSession.stop() }
        arSession.pause()
        onFinish?(result)
    }
}
