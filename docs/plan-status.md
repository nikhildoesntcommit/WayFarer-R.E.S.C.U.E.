# Where the development plan stands

One line per task of the plan (`final-plan.md`, kept outside this repository by the owner). Three states only:

- **Done**: built, tested, and the test is in this repository.
- **Waiting**: everything that can be done at a desk is done; the rest needs real devices, real people, a purchase or a
  decision by the owner. What is needed is stated.
- **Not started**.

A task is never marked done on the strength of something that was not measured.

## Phase 0: foundations and truth

| Task | State | Evidence, or what is needed |
|---|---|---|
| Freeze the exhibition build | Done | git tag `exhibition-2026` |
| GOV-01 licence and inventory | Done (owner to confirm the choice) | `LICENSE` (Apache 2.0), `docs/LICENSE.md` (CC BY 4.0), `NOTICE`, `docs/licences/third-party.md`, checked in CI. Open: reuse terms of the Census of India district totals |
| QA-01 continuous integration | Done | `.github/workflows/ci.yml`. It has not run on GitHub yet because nothing has been pushed |
| QA-02 three browser engines | Done | `playwright.config.ts`; suite green in Chromium, Firefox and WebKit locally |
| QA-05 honest sensor tests | Done | `e2e/scan.spec.ts` asserts the emulated data arrived |
| PLAT-02 error boundaries and recovery | Done | `e2e/faults.spec.ts` |
| ANL-05 no internal IDs in sentences | Done | `src/ai/__tests__` |
| ENG-01 full-length preview, replay by seed | Done | `src/engine/__tests__/phase0.test.ts` |
| ENG-02 no silent cut-off | Done | same |
| ENG-11 blocked-exit and hazard-zone tools | Done | `e2e/hazards.spec.ts` |
| MODEL-01 to 03 format version 3, validation, migrations | Done | `docs/format/`, `src/model/__tests__/format.test.ts` (10,000-file fuzz) |
| QA-09 refactors | Done in part | Engine split and module boundaries enforced by lint. `PlanEditor.tsx` is split by EDIT-01 |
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
