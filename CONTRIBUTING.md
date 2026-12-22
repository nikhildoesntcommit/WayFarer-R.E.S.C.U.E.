# Contributing to WayFarer R.E.S.C.U.E.

Thank you for your interest. WayFarer R.E.S.C.U.E. estimates how long it takes people to leave a building or a
region, so a wrong number can mislead someone planning for a real emergency. Contributions are welcome on that
understanding: correctness and honesty come before features.

## Ways to help

- **Report a problem** with the [bug template](../../issues/new?template=bug.yml). Attach the plan file (in the editor,
  More → Save file) or the report's JSON if you can; they let anyone reproduce the run exactly.
- **Send measurements.** Drill timings, door-flow counts, or a scan of a room checked against a tape measure are the
  most valuable contributions of all ([validation data template](../../issues/new?template=validation-data.yml)).
- **Suggest a feature** with the [feature template](../../issues/new?template=feature.yml). Say what you
  would use it for.
- **Improve the code or documentation** with a pull request.

## Working on the code

```sh
npm ci
npm run dev        # the app at http://localhost:5173
npm run check      # everything CI checks; run it before every push (about ten minutes)
```

Rules the code follows (CI enforces most of them):

1. **Every figure has a source or says ASSUMED.** Constants live in `src/constants.ts` with their
   source. Nothing in the interface states an accuracy that is not measured
   in `VALIDATION.md`.
2. **A change to the engine must keep the validation record within its locks.** `npm run validate` regenerates
   `VALIDATION.md`; `npm run validate:check` compares every figure with `docs/vv/locks.json`. Moving a lock is allowed
   only in a commit that says why.
3. **Results are deterministic.** The same plan and seed give the same result in Node, Chromium, Firefox and WebKit
   (recorded results in `src/engine/golden.json`, checked by `npm run golden:check`).
4. **Nothing leaves the device.** No request may leave the app's origin during normal use, except the AI model
   when somebody chooses to download it.
5. **No file in `src/editor` over 400 lines;** one file per editor tool.
6. **Accessible by default.** Danger is never shown by colour alone; every control is reachable by keyboard.

## Commits and pull requests

- One logical change per commit. The subject says what changed.
- Try the change in the app on a laptop and on a phone; a pull request must pass CI.
- User-visible changes get a line in [`CHANGELOG.md`](CHANGELOG.md).

## Licences

By contributing you agree that your code is released under the [Apache License 2.0](LICENSE) and your documentation
under [CC BY 4.0](docs/LICENSE.md). New dependencies must have a licence on the allow-list in `scripts/licences.mjs`.
