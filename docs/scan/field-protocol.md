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
6. Compute the floor area from these measurements.

## Scans (three repeats per room, per phone, per method)

1. Start the scan at the door, walk the room once clockwise at a normal pace, finish where you started.
2. On the review screen do **not** correct anything. Save the plan and export it (More → Save plan file).
3. Name the file `room-method-phone-repeat.json`, for example `classroom-arscan-pixel7-2.json`.
4. Note the lighting, anything unusual (mirrors, glass walls, people moving) and how long the scan took.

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

Every exported plan file and the reference sheet for its room go into `docs/scan/field/` (one folder per room). They
become the regression set of SCAN-03: every later change to the reconstruction is re-run against them.
