# Third-party licences

Written by `npm run licences` from `package-lock.json` and `docs/licences/other-sources.json`. Do not edit by hand.
The application's own code is under the Apache License 2.0 (`LICENSE`); its documentation and validation record
are under Creative Commons Attribution 4.0 (`docs/LICENSE.md`).

## Packages that ship inside the built application

| Package | Version | Licence |
|---|---|---|
| @fontsource/ibm-plex-mono | 5.3.0 | OFL-1.1 |
| @fontsource/ibm-plex-sans | 5.3.0 | OFL-1.1 |
| @mapbox/geojson-rewind | 0.5.2 | ISC |
| @mapbox/jsonlint-lines-primitives | 2.0.3 | MIT |
| @mapbox/point-geometry | 0.1.0 | ISC |
| @mapbox/tiny-sdf | 2.3.0 | BSD-2-Clause |
| @mapbox/unitbezier | 0.0.1 | BSD-2-Clause |
| @mapbox/vector-tile | 1.3.1 | BSD-3-Clause |
| @mapbox/whoots-js | 3.1.0 | ISC |
| @maplibre/maplibre-gl-style-spec | 20.4.0 | ISC |
| @mlc-ai/web-llm | 0.2.88 | Apache-2.0 |
| @mlc-ai/web-runtime | 0.28.0-dev2 | Apache-2.0 |
| @mlc-ai/web-tokenizers | 0.1.6 | Apache-2.0 |
| @mlc-ai/web-xgrammar | 0.1.27 | Apache-2.0 |
| @remix-run/router | 1.23.4 | MIT |
| @types/chrome | 0.0.266 | MIT |
| @types/filesystem | 0.0.36 | MIT |
| @types/filewriter | 0.0.33 | MIT |
| @types/geojson | 7946.0.16 | MIT |
| @types/geojson-vt | 3.2.5 | MIT |
| @types/har-format | 1.2.16 | MIT |
| @types/mapbox__point-geometry | 0.1.4 | MIT |
| @types/mapbox__vector-tile | 1.3.4 | MIT |
| @types/pbf | 3.0.5 | MIT |
| @types/supercluster | 7.1.3 | MIT |
| @webgpu/types | 0.1.74 | BSD-3-Clause |
| earcut | 3.2.4 | ISC |
| geojson-vt | 4.0.3 | ISC |
| get-stream | 6.0.1 | MIT |
| gl-matrix | 3.4.4 | MIT |
| global-prefix | 4.0.0 | MIT |
| idb | 8.0.4 | ISC |
| ieee754 | 1.2.1 | BSD-3-Clause |
| ini | 4.1.3 | ISC |
| isexe | 3.1.5 | BlueOak-1.0.0 |
| js-tokens | 4.0.0 | MIT |
| json-stringify-pretty-compact | 4.0.0 | MIT |
| kdbush | 4.1.0 | ISC |
| kind-of | 6.0.3 | MIT |
| loglevel | 1.9.2 | MIT |
| loose-envify | 1.4.0 | MIT |
| maplibre-gl | 4.7.1 | BSD-3-Clause |
| minimist | 1.2.8 | MIT |
| murmurhash-js | 1.0.0 | MIT |
| pbf | 3.3.0 | BSD-3-Clause |
| potpack | 2.1.0 | ISC |
| protocol-buffers-schema | 3.6.1 | MIT |
| quickselect | 2.0.0 | ISC |
| quickselect | 3.0.0 | ISC |
| react | 18.3.1 | MIT |
| react-dom | 18.3.1 | MIT |
| react-router | 6.30.6 | MIT |
| react-router-dom | 6.30.6 | MIT |
| resolve-protobuf-schema | 2.1.0 | MIT |
| rw | 1.3.3 | BSD-3-Clause |
| scheduler | 0.23.2 | MIT |
| supercluster | 8.0.1 | ISC |
| three | 0.187.0 | MIT |
| tinyqueue | 3.0.0 | ISC |
| tslib | 2.9.1 | 0BSD |
| use-sync-external-store | 1.7.0 | MIT |
| vt-pbf | 3.1.3 | MIT |
| which | 4.0.0 | ISC |
| zustand | 4.5.7 | MIT |

64 packages. Development tools (compiler, test runners, linters) are not listed because they are not distributed.

## Data bundled with the application (public/data)

All of this is the fallback data tier described in the README. It is replaced by region packs in REG-01, each of which carries its own manifest of sources and licences.

| Item | Where it is used | Source | Licence | Status |
|---|---|---|---|---|
| Country and state boundaries, major roads, rivers, populated places | Regional map and road graph | Natural Earth (naturalearthdata.com) | Public domain | As stated by the source; re-check at each release |
| Elevation grid | Flood and surge models | NOAA ETOPO1 global relief model | Public domain (work of the United States Government) | As stated by the source; re-check at each release |
| District population | People exposed in a region | Census of India 2011, Office of the Registrar General and Census Commissioner | Government of India; reuse terms to be confirmed before a public release | **Open: confirm reuse terms (owner)** |
| Shelter list | Shelter assignment | Derived by this project from Natural Earth populated places; capacities are assumed | Same as Natural Earth | Assumed capacities are marked in the app |

## Fonts

| Item | Where it is used | Source | Licence | Status |
|---|---|---|---|---|
| IBM Plex Sans and Mono | All interface text | @fontsource packages (IBM) | SIL Open Font License 1.1 | Read from the package metadata |
| STIX Two Math, cut down to the symbols used (src/science/stix-two-math.woff2) | Equations | STIX Fonts Project (docs/licences/stix-two-math.txt) | SIL Open Font License 1.1 | Read from the font's licence file |

## Models

The estimator's weights are produced by this repository's own scripts from this repository's own simulator. The language model is not distributed with the application: it is fetched from its publisher only if the user asks for it.

| Item | Where it is used | Source | Licence | Status |
|---|---|---|---|---|
| Evacuation-time estimator (src/ai/weights) | Quick estimate | Trained here (scripts/surrogate) on simulated rooms | Apache-2.0 (this project) | Own work |
| Qwen2.5-0.5B-Instruct (compiled for WebLLM) | Optional re-wording of the summary; downloaded on request, never bundled | Alibaba Cloud, via the MLC model repository | Apache-2.0 as stated by its publisher | To be retired by AI-20; licence to be re-confirmed if it is kept |

## Published methods implemented in the code

Equations and constants from the literature are not copyrightable, but each one is cited where it is used (src/constants.ts) and its reference still has to be checked against the source before it is quoted (plan Appendix B).

| Item | Where it is used | Source | Licence | Status |
|---|---|---|---|---|
| Collision-free speed model, SFPE door capacity, Weidmann curve, Holland wind profile and the other named methods | Engines | See src/constants.ts and docs/vv/matrix.md | Not applicable | References to be confirmed per Appendix B |
