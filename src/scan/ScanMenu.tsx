import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { arSupported } from './arSupport';
import { CameraPrivacy } from './CameraPrivacy';

/** The ways to describe a room, with the one that suits the phone offered first. */
export function ScanMenu() {
  const [ar, setAr] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void arSupported().then((v) => alive && setAr(v));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="screen">
      <header className="topbar">
        <Link to="/" className="btn small" data-testid="scan-back">← Home</Link>
        <h2>Scan a room</h2>
      </header>
      <main className="page" aria-label="Ways to scan a room">
        <p className="muted">Pick whichever is easiest where you are. All of them end in the same plan, which you can then correct on the next screens.</p>
        <CameraPrivacy />
        <div className="setting">
          <h3>Space capture: several rooms (iPhone or iPad with LiDAR)</h3>
          <div className="ctl"><Link className="btn primary" to="/scan/space" data-testid="scan-opt-space">Space capture</Link></div>
          <p>New. In the WayFarer iPhone app, walk from room to room; Apple&rsquo;s RoomPlan measures walls, doors, windows and furniture with the LiDAR scanner and joins the rooms into one plan. A capture file saved from the app can be opened on any device. Tested on made-up captures only so far.</p>
        </div>
        <div className="setting">
          <h3>Scan the whole room (AR, walk round it)</h3>
          <div className="ctl">
            {ar ? <Link className="btn primary" to="/scan/room" data-testid="scan-opt-room">Start room scan</Link> : <span className="btn" aria-disabled="true">{ar === null ? 'Checking…' : 'Not on this phone'}</span>}
            {' '}<Link className="btn" to="/scan/practice" data-testid="scan-opt-practice">Practice (simulated)</Link>
          </div>
          <p>New. Carry the phone round the room with the camera on the walls. It collects depth measurements the whole time and builds the plan from them: walls, corners (even ones hidden behind furniture), doorways and furniture, and it shows which walls it measured and which it guessed. Needs an Android phone with Chrome and ARCore; best with a depth camera. It has been tested on simulated rooms only, not yet on a real phone, so check one wall with a tape. <em>Practice</em> runs the same thing on a simulated room, on any device.</p>
        </div>
        <div className="setting">
          <h3>Trace the walls from one spot (any phone)</h3>
          <div className="ctl"><Link className={ar === false ? 'btn primary' : 'btn'} to="/scan/sweep" data-testid="scan-opt-sweep">Start tracing</Link></div>
          <p>New. For iPhones and any phone without AR. Stand still, hold a button and run the crosshair along the line where the walls meet the floor. Straight walls are fitted through hundreds of readings, so it is steadier than tapping corners one by one, and a corner hidden by furniture is still found. The scale depends on the phone height you type, so you fix it afterwards with one tape measurement.</p>
        </div>
        <div className="setting">
          <h3>Tap the corners while walking (AR)</h3>
          <div className="ctl">
            {ar ? <Link className="btn primary" to="/scan/ar" data-testid="scan-opt-ar">Start AR scan</Link> : <span className="btn" aria-disabled="true">{ar === null ? 'Checking…' : 'Not on this phone'}</span>}
          </div>
          <p>Point the camera at the floor, walk to each corner and tap. The phone tracks its own movement, so you can see the room from anywhere, including a large hall. The most accurate option, and phones with a depth sensor are used automatically for a tighter result. Needs an Android phone with Chrome and AR support; iPhones and iPads do not allow this in a web page.</p>
        </div>
        <div className="setting">
          <h3>Walk along the walls</h3>
          <div className="ctl"><Link className="btn primary" to="/scan/walk" data-testid="scan-opt-walk">Start walking scan</Link></div>
          <p>For any phone with motion sensors. Hold the phone flat, walk along each wall and tap at every corner; the phone counts your steps. Accuracy is a few percent, and you fix the scale on the next screen with one tape measurement.</p>
        </div>
        <div className="setting">
          <h3>Type the size</h3>
          <div className="ctl"><Link className="btn primary" to="/scan/size" data-testid="scan-opt-size">Enter the size</Link></div>
          <p>The quickest and most exact way if you know the length and width: a rectangular room or an L-shaped one.</p>
        </div>
        <div className="setting">
          <h3>Aim from one spot (any camera)</h3>
          <div className="ctl"><Link className={ar === false ? 'btn primary' : 'btn'} to="/scan/camera" data-testid="scan-opt-camera">Open the camera</Link></div>
          <p>The quick option for any phone, including iPhones. Stand in one place, put the crosshair on each floor corner and tap; the lens does not matter, only the phone’s tilt and compass. Every corner must be visible from where you stand. Each corner shows its likely error in centimetres.</p>
        </div>
        <p className="muted">How accurate is each method? <Link to="/field" data-testid="scan-field">Field test of the scanner</Link>: compare scans of a room with its tape measurements.</p>
      </main>
    </div>
  );
}
