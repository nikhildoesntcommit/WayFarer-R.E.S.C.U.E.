# The WayFarer project file, format version 3

A WayFarer project is one JSON document (`*.wayfarer.json`). This page explains it; the exact rules are in
[`plan-v3.schema.json`](plan-v3.schema.json), which is generated from the description the app itself validates against
(`src/model/format.ts`). A test fails if the two ever differ, so the schema is always what the app really accepts.

## Principles

1. **Only what the user made is stored.** Thick wall shapes, which doors are final exits, and the outline of closed walls
   are worked out when the file is loaded. A file therefore cannot contradict itself.
2. **Every load is validated**, whether the plan comes from a file, from the device's own storage, or from a shared link.
   Wrong types, numbers out of range, over-long text and over-long lists are errors; the app says where and why
   (`buildings[0].levels[0].walls[3].a.x: must be a number`) and loads nothing.
3. **Unknown fields are dropped**, and the app says how many. The one exception is `extras` (at project and at level),
   which is kept and written back untouched so that a file made by a later version survives a round trip through this one.
4. **The same content always gives the same bytes**: keys in the order below, numbers rounded to a millionth of a metre.
   Load then save changes nothing.
5. **Metres, seconds, y up.** Coordinates are plan metres with x to the right and y up the page. Times are seconds from the
   start of the scenario.

## Shape

```
project file
├─ format            "wayfarer-project"
├─ formatVersion     3
├─ app               { name, version }      the program that wrote the file
├─ project           { id, name, createdAt, updatedAt }
├─ buildings[1]
│   └─ { id, name, levels[1] }
│        └─ level
│            ├─ id, name, elevationM, heightM?, origin, metresPerCell?
│            ├─ outline[]         used while the walls do not close (a scan keeps its measured outline)
│            ├─ walls[]           { id, a, b, thicknessM?, kind?, curve? } centre-lines (0.2 m thick unless stated)
│            ├─ openings[]        { id, wallId, a, b, widthM, ... }  doors; exits are derived, not stored
│            ├─ obstacles[]       { id, label, polygon }             furniture, pillars
│            ├─ slowZones[]       { id, kind, label, polygon, speedFactor }
│            ├─ peopleAreas[]     { id, label, polygon, people, mix }
│            ├─ hotspots[]        { id, label, at, people, radiusM, mix }
│            ├─ hazards[]         { id, kind, activeAtS, at? | polygon? | openingId?, effect?, speedFactor?, lethalAfterS? }
│            ├─ underlay?         a PNG or JPEG data URL to trace over, with its position and size
│            ├─ scan?             how a scanned level was captured: method, device, sensor, coverage, wall scatter, inferred walls, calibration
│            ├─ scanEvidence?     the room scan's evidence grids (text, format wayfarer-scan-evidence), to draw the walls again; never a picture
│            └─ extras?           kept, never interpreted
├─ scenario          { alarmTimeS, response, exitKnowledge?, maxTimeS?, masterSeed, exitAssignment }
└─ extras?           kept, never interpreted
```

Version 3 holds **exactly one building with one level**. The nesting exists so that the multi-storey format adds levels
without moving anything that is already here.

## Notes on particular fields

| Field | Meaning |
|---|---|
| `origin` | `drawn`, `scan`, `typed` or `imported`. For `drawn` and `imported` the outline is always traced from the walls; for `scan` and `typed` the stored `outline` is used until the walls close. |
| `openings[].wallId` | The wall the door is cut into. A door in the outer wall is a final exit; the app decides that from the geometry on every load. |
| `openings[].doorType`, `leaves`, `swing`, `selfClosing` | Optional (added in app 4.x, still format version 3): what kind of door it is. Absent means a plain opening, which is how every older file reads. |
| `openings[].lockedFromS` | Optional: the door is locked or shut from this many seconds after the start, and nobody passes it after that. |
| `openings[].capacityBasis`, `capacityPps`, `capacitySource` | Optional: where the door's capacity comes from. `sfpe` (the default) uses the handbook value for its type; `emergent` sets no limit; `measured` and `code` use `capacityPps` (persons per second through the whole door) and say where it came from. |
| `mix` | Shares of adults, children, older adults and wheelchair users. Normalised when used. |
| `hazards[].kind` | `fire_origin` needs `at`; `blocked_exit` needs `openingId`; `no_go_zone` needs `polygon`. |
| `hazards[].effect` | For a `no_go_zone`: `closed` (nobody may enter; people inside walk out), `slow` (passable at `speedFactor`), `lethal` (closed, and fatal after `lethalAfterS` seconds inside). **Absent means lethal at once**, which is what files written before this field existed always meant. |
| `scenario.response` | `immediate`, `drilled`, `typical`, `slow` or `asleep`: how quickly people start to move. |
| `scenario.exitKnowledge` | Optional (from version 6.0.0): `all`, `regular` or `visitors`: how well people know the exits. Absent: follows from `response`. |
| `openings[].entrance` | Optional (from version 6.0.0): people normally come in by this exit. Absent on every exit: the widest ones are taken. |
| `scenario.maxTimeS` | Stop each run after this long. Absent: chosen from the size of the building and the crowd. |
| `scenario.masterSeed` | The same seed gives the same result. |
| `scenario.exitAssignment` | People area or hotspot id → the exit its people are told to use. |
| `underlay.dataUrl` | Must begin `data:image/png;base64,` or `data:image/jpeg;base64,`. Nothing else is accepted. |

## Limits

Coordinates within ±50 km; up to 20,000 walls, 5,000 doors, 5,000 obstacles, 2,000 people areas, 2,000 hotspots,
2,000 slow zones, 500 hazards; polygons of 3 to 2,000 points; up to 100,000 people in one area; names up to 200
characters; ids of 1 to 64 letters, digits, `_ . : -`, each unique in the file; a traced picture up to 8 MB; a whole
file up to 40 MB. The current values are in `LIMITS` in `src/model/format.ts`.

## Older plans

| Was | What happens on load |
|---|---|
| Version 1 (people areas were called zones, exits were ticked by hand, no hotspots) | Zones become people areas; exits are worked out from the geometry, so an interior door that had been ticked "exit" stops being one; percentages in a mix are normalised. |
| Version 2 | Loaded as it is. |
| Version 2 written by app version 4 (it added slow zones, the response setting, furniture labels, a traced picture and scan details without changing the number) | Those fields are kept. |
| Identifiers with characters the format does not allow | Replaced, and every reference to them is updated. The app says how many. |
| A file from a newer format | Refused, with a message to update the app. |

A plan of each old shape was loaded and simulated when version 5.0.0 was tested.
