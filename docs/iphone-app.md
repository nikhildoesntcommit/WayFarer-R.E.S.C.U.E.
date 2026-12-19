# The WayFarer iPhone app (full 3-D mesh scan)

The web app's **camera room scan** works in any phone browser: you aim at the corners and doorways, and the motion
sensors measure the room. A browser on an iPhone cannot give a web page the camera's depth and motion tracking, so the
**full 3-D mesh scan**, which works like Polycam's Space mode, runs in the WayFarer iPhone app. It is the same app
inside a thin native shell, plus the capture screen:

- **iPhones with LiDAR** (Pro models): Apple's RoomPlan finds walls, doors, windows and furniture as you walk round.
- **Other iPhones (13 or newer)**: the camera and ARKit track the phone, and a depth model (Apple's Core ML build of
  Depth Anything V2, small) turns each picture into distances; the pieces are fused into a net over the room.

GitHub's CI builds this app on every push to `main` (the "iOS app builds (unsigned)" job). It has not yet been tried
on a real phone.

## Putting it on your own iPhone (free, no developer account)

You need a Mac with Xcode (free from the App Store), the iPhone and its cable, and your Apple ID.

1. In Terminal, in the project folder: `npm ci`, then `npm run native:ios`. This fetches the depth model (about 50 MB),
   builds the web app and copies it into `ios/`.
2. Open `ios/App/App.xcodeproj` in Xcode.
3. Select the **App** target → **Signing & Capabilities** → tick **Automatically manage signing**, and choose your
   Apple ID as the **Team** (Xcode → Settings → Accounts adds it). If Xcode says the bundle identifier is taken,
   change `io.github.nikhildoesntcommit.wayfarer` to something of your own, such as `com.yourname.wayfarer`.
4. Plug in the iPhone, unlock it, and choose it as the run destination at the top of Xcode. On the iPhone, turn on
   **Settings → Privacy & Security → Developer Mode** if it asks, and restart.
5. Press **Run** (▶). The first time, the iPhone asks you to trust the developer: **Settings → General → VPN & Device
   Management** → your Apple ID → **Trust**.

An app signed with a free Apple ID works for **7 days**; after that, plug the phone in and press Run again. For the
exhibition, do this on the day before or the morning of.

In the app: **Scan → Full 3-D mesh scan**. Walk round each room slowly, from floor to ceiling, until no blue is left;
press **Way out** at each door that leads outside, **Next room** at each doorway you go through, then **Finish**.
