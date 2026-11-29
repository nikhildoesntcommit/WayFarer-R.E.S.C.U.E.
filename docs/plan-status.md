# Where the development plan stands

One line per task of the plan (`final-plan.md`, kept outside this repository by the owner). Three states only:

- **Done**: built, tested, and the test is in this repository.
- **Waiting**: everything that can be done at a desk is done; the rest needs real devices, real people, a purchase or a
  decision by the owner. What is needed is stated.
- **Not started**.

A task is never marked done on the strength of something that was not measured.

**Demo-ready main.** `e2e/demo.spec.ts` is the demonstration path, run by CI in Chromium, Firefox and WebKit: a template
simulated to results and its report; a practice scan that becomes a plan, is marked and simulated; a cyclone on the map
to results; and a template run to its report with the network off after one visit. Main is not left with it failing.

## Phase 0: foundations and truth

| Task | State | Evidence, or what is needed |
|---|---|---|
| Freeze the exhibition build | Done | git tag `exhibition-2026` |
| GOV-01 licence and inventory | Done (owner to confirm the choice) | `LICENSE` (Apache 2.0), `docs/LICENSE.md` (CC BY 4.0), `NOTICE`, `docs/licences/third-party.md`, checked in CI. Open: reuse terms of the Census of India district totals |
| QA-01 continuous integration | Done | `.github/workflows/ci.yml`, green on GitHub in Chromium, Firefox and WebKit since 29 November 2026. Its first runs found two faults, both fixed: the test server ran under the Pages path inside GitHub Actions, and simulations of parallel tests starved each other on four-core runners |
| QA-02 three browser engines | Done | `playwright.config.ts`; suite green in Chromium, Firefox and WebKit locally |
| QA-05 honest sensor tests | Done | `e2e/scan.spec.ts` asserts the emulated data arrived |
| PLAT-02 error boundaries and recovery | Done | `e2e/faults.spec.ts` |
| ANL-05 no internal IDs in sentences | Done | `src/ai/__tests__` |
| ENG-01 full-length preview, replay by seed | Done | `src/engine/__tests__/phase0.test.ts` |
| ENG-02 no silent cut-off | Done | same |
| ENG-11 blocked-exit and hazard-zone tools | Done | `e2e/hazards.spec.ts` |
| MODEL-01 to 03 format version 3, validation, migrations | Done | `docs/format/`, `src/model/__tests__/format.test.ts` (10,000-file fuzz) |
| QA-09 refactors | Done | Engine split and module boundaries enforced by lint; `PlanEditor.tsx` split by EDIT-01 |
| ENG-13 reference devices and benchmark | Waiting | Harness done (`npm run bench`, Diagnostics page). Needs the three named phones and two laptops; only the development machine is recorded (`docs/bench/`) |
| ENG-16 identical results across browsers | Done | Golden results checked in Node, Chromium, Firefox and WebKit |
| SCAN-01 first real-phone measurements | Waiting | Protocol written (`docs/scan/field-protocol.md`). Needs phones, a laser meter and five rooms |
| VV-01 verification and validation matrix | Done, one gap | `docs/vv/matrix.md`, generated. ISO 20414 could not be read (it has to be bought) |
| BENCH-01 benchmark matrix confirmed | Done in part | `docs/benchmark/matrix.md`: Pathfinder, JuPedSim, Vadere read; five corrections recorded; the other tools are listed as not yet confirmed |
| GOV-02 statement of intended use | Done (legal review waiting) | First run, Help, report footer. Needs review by a lawyer or professional-body contact |
| DOC-07 exhibition wording removed | Done | `e2e/settings.spec.ts`; origin kept in Help → History |
| REP-02 roles and sign-off | Done | `e2e/report.spec.ts` |

**Phase 0 gate** ("CI green in three engines; no known wrong statement in the interface; every stored plan migrates;
phone timings and first scan errors in the repository; the matrix exists"): met except for the two measurements that
need phones (ENG-13, SCAN-01).

## Phase 1: excellence of what exists

| Task | State | Evidence, or what is needed |
|---|---|---|
| ENG-05 routing accuracy | Done | `src/engine/__tests__/fmm.test.ts`: at most 0.83 % path-length error on 20 analytic geometries, 1.8 times the old cost |
| ENG-06 congestion-aware routing | Done | Every 10 s the routing fields of the exits concerned are remade with the walking speed a jam allows (speed-density relation over 1 m squares above 1.5 people/m², smoothed; crowding within 5 s of a final exit is left to the existing exit-queue estimate); exit changes keep their hysteresis. Two-route test building: the long free route's share rises from 1 % to 52 %, last-out falls from 196 s to 102 s, each person passes the partition about once (`src/engine/__tests__/congestion.test.ts`). Cost: about 17 % more per trial on the example hall; route choice adds spread, so that plan now needs 200 trials and ends at ±3.7 % (reported as not settled). Golden results regenerated |
| ENG-07 body shape and real blocking | Done in part | Body centre keeps its wall clearance under pressure. Wheelchair users route on fields with doors narrower than 0.80 m closed, are stopped at such a door, hold up those behind, and are reported as "cannot get out" with a finding (`src/engine/__tests__/access.test.ts`). Open: per-profile body dimensions and a data-based shoulder-turning rule (with OCC-01) |
| ENG-08 density measured properly | Done | Voronoi density clipped at walls, level-of-service time; `src/engine/__tests__/density.test.ts` |
| ENG-09 crowd-danger indicators | Done | Pressure, crush and counter-flow maps; stop-and-go case flags, free flow does not |
| ENG-10 exterior and assembly | Done in part | Assembly areas drawn outside the building (name, capacity or area at 2 people per m², ASSUMED); each person walks from their exit to the nearest one in a straight line at their own speed; "everyone at the assembly point" is a separate time with its why; an area too small for its crowd is a finding; every template has one (`src/engine/__tests__/assembly.test.ts`, `e2e/assembly.spec.ts`). Not yet: exterior ground with paths, gates and roads, and crowding outside |
| ENG-12 doors as real objects | Done | Kind (opening, hinged, double, sliding, revolving, turnstile, roller shutter, gate), leaves, swing, self-closing, locked from a time, and a capacity basis (handbook for the type, not limited, measured, code) with its source, in the file format and the door dialog. Revolving doors and turnstiles carry an ASSUMED value marked as needing a source. A lock stops flow at its time and people reroute (`src/engine/__tests__/doortypes.test.ts`, `e2e/doors.spec.ts`) |
| ENG-18 incremental re-simulation | Done | The grid and every routing field are kept by a fingerprint of the geometry and hazards; a change of head count, reaction, alarm or assignment reuses them, with identical results (`src/engine/__tests__/access.test.ts`) |
| VV-02 component tests | Done for every component the app has | 27 of 48 published tests automated, one in part (`docs/vv/matrix.md`, run by `npm run validate` and the unit tests). The rest test features that do not exist yet and are mapped to the task that brings them: stairs (VERT-02, 03, 04), lifts (VERT-09), visibility and incapacitation (FIRE-06, 07), counter-flow (ENG-20), groups (OCC-07), familiarity and social influence (OCC-05). One automated case is a published known deviation: a large crowd round a corner (RiMEA 15), for ENG-04 with VV-11 |
| VV-03 numerical tests | Done | `VALIDATION.md` section 4 (`src/engine/vv/numerics.ts`): every setting on the same 16 seeds. Default step 0.1 s against 0.05 s: mean time −0.2 % ± 0.3 %, last out 0.2 % ± 1.6 %; default cell 0.25 m against 0.125 m: −0.2 % ± 0.3 % and −1.1 % ± 1.6 %; orders within noise. Interval width falls as trials^−0.55; five master seeds agree within their intervals; cross-engine determinism is ENG-16. Found: at a 0.2 s step the model breaks down (last out 344 s instead of 107 s), so no setting may offer a step above 0.1 s (noted in `constants.ts`; the step is not a user setting today) |
| VV-04 analytical cases | Done in part | Single door (a waiting crowd drains at the door's capacity: 0.0 % off at 0.8, 1.0 and 1.8 m), corridor (one person at their free speed), a door fed at a known rate faster and slower than it serves (0.1 % and 0.7 % off), floor marked as stairs: each within 2 % of the hand calculation, in `VALIDATION.md` and `docs/vv/matrix.md`. A stair as an object waits for VERT-02 and VERT-03; the lift cycle for VERT-09 |
| VV-23 regression lock | Done | All 138 figures of the validation record are locked with a tolerance in `docs/vv/locks.json` (5 % or 0.01 by default; a case's verdict exactly); CI fails if one moves outside it, appears or vanishes (`npm run validate:check`). Moving a figure means changing the lock in a commit that says why |
| VV-05 property and metamorphic tests | Done | `src/engine/__tests__/properties.test.ts`: 10,000 random buildings for the capacity network (more people, wider or closed openings, scaling) and 10,000 random floors for the routing solver (mirror images agree within its 1.5 % band, measured worst 1.44 %; time scales with cell size and speed); 24 random rooms through the full simulation (wider exit, more people, mirrored room, conservation). Found and corrected: the documentation of the doors-only time, which leaves out people who are cut off |
| ANL-01 per-person timeline | Done | React, free and delayed parts sum to each person's total |
| ANL-02 where the time goes | Done | Planted bottleneck ranked first in six test buildings (`src/analysis/__tests__/analysis.test.ts`) |
| ANL-03 capacity network | Done | Minimum cut matches hand analysis on the test buildings |
| ANL-04 findings rebuilt | Done | `src/analysis/analyse.ts`; `src/analysis/__tests__/findings.test.ts`: no single-exit or ordinary-queue "critical", every finding states people and time, no identifiers in sentences |
| ANL-06 single failures (N−1) | Done (screen only) | Door-capacity estimate per exit and limiting opening, shown as the table "If one opening is lost" under Results → Tables with a rough clearance time for each (`src/results/__tests__/tables.test.ts`, `e2e/results.spec.ts`); confirming the worst by simulation waits for the mesoscopic model (ENG-23) |
| ANL-07 equity | Done | By kind of person and by people area, with the gap and its main reason |
| ANL-08 graded status | Done | Six indicators replace PASS / CRITICAL for buildings (`e2e/report.spec.ts`); the regional path keeps its stamp until REG-60 |
| UQ-01 to UQ-04, UQ-06 to UQ-08 | Done | `src/uq/__tests__`. On screen under Results → Uncertainty: the tornado chart with its table (UQ-03), the two bands (UQ-04, explained in Help in three sentences) and why the worst trials are bad (UQ-08) (`e2e/results.spec.ts`). These three were computed but not shown until the audit of 29 November 2026 |
| RES-01 clearance curve | Done | Per trial arrivals on 200 time bins for everyone, each exit, kind, area and room people start in (rooms added in the audit); median and 5–95 band; crosshair, table view (`src/engine/__tests__/curves.test.ts`, `e2e/results.spec.ts`). Per level waits for VERT-01 |
| RES-02 distributions | Done | Histograms of last-out per trial and of every person's time, percentiles marked |
| RES-03 flow at every opening | Done | Mean passages per second at every door against its SFPE capacity |
| RES-04 replay | Done | Typical, quickest, slowest or any trial re-run from its seed in a worker; play, scrub, speed; colour by activity, kind, the exit each person leaves by, or delay so far; follow one person (tap them or type their number) with their path so far, what they are doing and when and where they leave (`e2e/results.spec.ts`, `src/results/__tests__/tables.test.ts`) |
| RES-05 maps | Done in part | Maps tab: density while in use, highest density, level of service, time congested, time lost, usage, walking speed, walk to the nearest exit, time above crush density, crowd turbulence, counter-flow; each with units, legend and a line saying what it shows (`e2e/results.spec.ts`). Smoke visibility and layer height wait for the zone fire model (FIRE-02, FIRE-08) |
| RES-06 tables | Done | By area, room, exit, kind and opening; sortable; CSV (`src/results/__tests__/tables.test.ts`). The room table counts each person in the room they start in, tallied by the engine. Per stair waits for VERT-01 |
| RES-09 target and fire margins | Done in part | Target time with its source in the scenario; the time indicator is graded against it with the margin's interval, and exceeding it is a finding (`src/analysis/__tests__/findings.test.ts`, `e2e/assembly.spec.ts`). The RSET-against-ASET panel waits for the fire model (FIRE-10) |
| RES-11 export | Done | Result JSON, per-trial CSV, curves CSV, tables CSV, trajectories in PedPy's text form, each map as a grid (ESRI ASCII) and as a picture, every map in one zip (`src/results/__tests__/mapGrids.test.ts`, `e2e/results.spec.ts`). CI reads the trajectory export with PedPy 1.5.1 itself (`scripts/pedpy/read_export.py`); doing so found that PedPy could not read the unit in the old header, now fixed |
| RES-16 provenance | Done | Every figure in the key numbers opens what it is, how it was worked out, and the manifest |
| MODEL-04 attachments | Done | Traced pictures are stored once in their own store, keyed by hash, and referenced from the plan; put back on opening and on every export; pictures nothing refers to are purged. With a 3 MB picture the autosave stays under 30 ms and the stored plan under 50 kB on the development machine (`e2e/attachments.spec.ts`; timing shown on the Diagnostics page). Scan evidence and photos will use the same store (SCAN-02, SCAN-15) |
| MODEL-05 project library | Done (timing waiting) | Home lists projects with drawing, date, size and result; search, rename, duplicate, archive, delete with undo (kept a week) (`e2e/library.spec.ts`). The "200 projects in 200 ms on the reference phone" check needs the phone (ENG-13). Templates arrive with MODEL-10 |
| MODEL-07 stored results | Done (timing waiting) | Every run is stored with its plan and manifest; reopening shows it without simulating; a changed plan marks it out of date. Reading a plan back no longer alters its group mixes, which had made every stored result look stale (`src/persistence/__tests__/library.test.ts`). The 5,000-person "under 1 s" check needs the reference phone |
| RES-07 scenario comparison | Done | Any two stored results of a project: what changed in words, paired difference with interval and "B quicker in n of N", both curves on one chart, difference map of time lost (`src/compare/__tests__/planDiff.test.ts`) |
| RES-08 scenario manager | Done | Named scenarios share the seed; "run all out of date" runs them one after another unattended; matrix of results. Ten scenarios run unattended and tabulate (`e2e/library.spec.ts`; the test had covered two until the audit) |
| MODEL-10 templates | Done, 11 of 12 | Classroom block, assembly hall, office floor, hostel, clinic, cinema, place of worship, wedding hall, shop floor, stadium stand section, metro concourse, each with a worked scenario, in a gallery on Home; each is checked, read back from a file and simulated in `src/templates/__tests__/templates.test.ts` (3 trials each, 0.0 to 2.0 s on the development machine). The multi-storey school waits for VERT-01 and VERT-02 |
| MODEL-08 project file | Done | `.wayfarer`: a zip (written and read by the app itself, `src/model/zip.ts`) with each scenario as a standard plan file and as the exact plan, its stored results with typed arrays kept bit for bit, and a manifest with SHA-256 checksums. Import is always a copy; the copy opens to its result, which is still current (`src/model/__tests__/projectFile.test.ts`, `e2e/library.spec.ts`). Found and fixed on the way: reopening a stored plan dropped door properties, assembly areas and the target time; plan fingerprints now work at the file's precision |
| MODEL-09 storage management | Done | Settings: space used and allowed, per-project sizes, ask the browser to keep the storage, back up everything, restore without overwriting, remove everything (`e2e/library.spec.ts`). Quota exhaustion was already caught and explained (PLAT-02) |
| REP-04 report integrity | Done | The report's JSON carries the plan file, the manifest and checksums; "Verify a report" on Home says whether it is intact and whether the plan has changed since, and opens the exact plan (`src/report/__tests__/integrity.test.ts`, `e2e/report.spec.ts`) |
| PLAT-07 privacy | Done | Privacy statement in Help; `e2e/privacy.spec.ts` fails if any request leaves the app's origin during the building, report and map workflows |
| EDIT-01 tool-plugin architecture | Done | `src/editor/`: a shell (`Editor.tsx`: canvas, selection, history, snapping, inspector) and one file per tool implementing `EditorTool` (`down/move/up/paint/hint/bar`), listed in `registry.ts`; no file over 400 lines (largest 279), checked by `src/editor/__tests__/editor.test.ts`, which also drives tools without a screen. The forms are a docked inspector floating over the canvas edge (a bottom sheet on a phone), so the plan never moves under the pointer when one opens. `components/PlanEditor.tsx` (1,323 lines) is gone. Seen while doing it, for EDIT-19 and PLAT-14: on a phone the editor's top bar cuts off Fit, More and Continue |
| EDIT-02 one editor, two layers | Done | "Building" and "People and hazards" are layers of one editor with a switch in the top bar; /draw and /mark render the same component, so switching keeps the view and the undo history. A door is added while marking without leaving the plan, and one undo removes it from the other layer (`e2e/editor.spec.ts`) |
| EDIT-03 command history | Done | Every edit is a named command; Undo and Redo say what they undo ("Undo Move wall"); a History list undoes back to any step; quick repeats on the same thing (typing a wall length) join one step; a drag is one step. The history (30 steps) is stored per plan in IndexedDB with pictures stored once, and is restored after a reload (`e2e/editor.spec.ts`). Found on the way, fixed separately: companions could start outside their people area |
| UQ-05 model-form band | Waiting on ENG-03 | Needs the second and third movement models |

**Audit of the Phase 1 tasks marked Done (29 November 2026).** Each was checked against its "done when" in the plan.
Fixed where it fell short: UQ-03, UQ-04 and UQ-08 were computed but not on screen; the N−1 table of ANL-06 was computed but not shown; RES-06 had no table by room; RES-04 lacked colour by exit and following one person; RES-01 had no curves by room; RES-08's test ran two scenarios, not ten.
