# Field protocol for measuring the room scan (SCAN-01)

Nothing about scan accuracy may be claimed until this protocol has been run on real phones and the results are in
`docs/scan/field-results.md`. Everything measured so far came from a simulated depth camera.

## What is needed

- A laser distance meter (accuracy 2 mm or better) and a steel tape for door widths.
- Three Android phones that run the walk-round AR scan in Chrome: one low-end, one mid-range, one high-end. Note the
  exact model, Android version, Chrome version and whether the scan reported "depth" or "rays".
- Any other phone (including an iPhone) for the one-spot wall trace and the older methods (SCAN-17).
- Five rooms:

| Room | Why |
|---|---|
| Small room, about 3 m by 3 m, little furniture | The easy case; checks scale |
| Classroom with desks, about 6 m by 8 m | Furniture hides the wall bases |
| L-shaped room | Not every wall is visible from one place |
| Hall, longest side over 15 m | Beyond the 6 m depth range; tracking drift |
| Corridor at least 20 m long | Drift along a featureless space |

## Reference measurements (once per room)

1. Sketch the room and letter each corner A, B, C ... clockwise.
2. Measure every wall length corner to corner at about 1.5 m above the floor, twice; record the mean.
3. Measure both diagonals (or enough of them to fix the shape of a room that is not a rectangle).
4. Measure the clear width of every door and its distance from the nearest corner.
5. Measure the ceiling height at two places.
6. Type them into the app's field page (Scan → *Field test of the scanner*, or `/field`): wall lengths in order,
   inside angles that are not 90° (for example `D=270` for the inside corner of an L), diagonals, doors (wall,
   distance from its first corner, clear width) and ceiling heights. The page builds the outline from them and says
   whether it closes and agrees with the diagonals; a gap of more than 5 cm means a reading or an angle is wrong.
   It works out the floor area. Save the sheet (*Save the reference sheet*): it becomes the room's `reference.json`.

## Scans (three repeats per room, per phone, per method)

1. Walk-round AR scan: on its start screen open *Field test of the scanner*, tick *Keep a raw recording* and type
   the room and the phone model (both are remembered for the next scan). Every frame's camera position and depth
   readings are kept (no picture).
2. Start the scan at the door, walk the room once clockwise at a normal pace, finish where you started.
3. On the review screen do **not** correct anything. For the AR scan press *Save the raw recording*: the file is
   named `room-arscan-phone-time.wfscan.json`. For every method, also use the plan and save the plan file (More →
   Save plan file), named `room-method-phone-repeat.json`, for example `classroom-sweep-iphone13-2.json`.
4. Note the lighting, anything unusual (mirrors, glass walls, people moving) and how long the scan took. Where the
   phone gives one, the recording also keeps its own estimate of the light once a second: one scan in a dim room
   (curtains drawn, one lamp) next to the same room lit sets the "too dark" threshold, which is a placeholder until
   then (`DARK_LIGHT` in `src/scan/room/guide.ts`).
5. Add the files to the field page to see each scan against the targets at once, on site.

## What is recorded for each scan

| Quantity | How it is computed |
|---|---|
| Wall length error | Each scanned wall against its reference: absolute (cm) and relative (%) |
| Corner position error | After the best rigid fit of scanned corners onto reference corners: distance per corner (cm) |
| Area error | Scanned floor area against reference (%) |
| Doors | Found or missed; width error (cm); position error along the wall (cm) |
| False doors | Doorways reported where there is none |
| Walls marked as guessed | Count, and whether each guess was right |
| Ceiling height (when SCAN-04 lands) | Error (cm) |

## Acceptance (the targets of the plan, Part 7)

| Method | Target |
|---|---|
| Depth without LiDAR | Lengths within the larger of 8 cm or 2.5 %; area within 4 %; at least 85 % of doors found |
| No AR (one-spot trace and older methods) | Lengths within 5 % after one calibration distance; area within 8 % |
| LiDAR (native capture, Phase 4) | 95 % of lengths within the larger of 3 cm or 1 %; area within 2 %; at least 95 % of doors found, widths within 5 cm |

These targets were set before any measurement. If a target is missed it is the claim that changes, not the target.

## Keeping the recordings

Every recording, exported plan file and the reference sheet for its room go into `docs/scan/field/<room>/` (the
sheet as `reference.json`). `npm run field:results` compares them all and writes `field-results.md`; recordings are
replayed through the current reconstruction, so the results change when the scanner does. CI regenerates the file
and fails when it differs from the one committed: they are the regression set of SCAN-03, and every change to the
reconstruction shows its effect on the real rooms in the same commit.

The comparison (`src/scan/field/compare.ts`) needs no matching by hand: the scanned outline is fitted onto the
measured one (a rigid fit, never a mirror image; for a symmetric room the doors decide which way round it stands).
The room as measured is the floor inside the walls: from version 4.5.0 a scanned plan draws its walls outside the
measured outline, and a plan file from an earlier version is read the way it was drawn.
