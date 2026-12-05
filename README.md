# PlotBench v1.4.1 online — parity bug-fix release (based on v1.4_online)

## v1.4.1 fixes (checked against AiSight Desktop v101)
Upload the changed files `science.js`, `studios.js`, `layout.js`, `chart.js`, `selftest.js`, `index.html` and `README.md` (or simply all files). Asset URLs now carry `?v=1.4.1`, so browsers fetch the new scripts.

Gas evolution (Emerson X-STREAM)
- Timestamps: replaced the browser date guesser, which read `05.12.2026` as 12 May and rejected `25.11.2026`, with the eight desktop formats (`%d.%m.%Y`, `%m/%d/%Y`, `%d/%m/%Y`, ISO …). The first format that parses every row and runs forward is used.
- Header found with or without the leading `#`; tab, semicolon or comma separators.
- All ppm, ppb and % channels are offered in a Channel selector (ppb ÷ 1000, % × 10⁴ → ppm), not only the first ppm channel.
- Defaults match the desktop: 10 mL/min and V_m 22414 mL/mol (0 °C, 1.01325 bar, sccm). v1.4 used 24465 (25 °C), giving rates ~9 % lower than the desktop.
- Desktop inlet-flow dilution correction x/(1−x) applied by default ("Flow measured at" selector; choose Analyser inlet to switch it off).
- Rate mode now reports total evolved µmol (trapezoid over the whole log) and the peak rate.

Readers
- XRD: any line whose first two fields are numeric (desktop `load_xy`): `.xye`, Rigaku `.ras`, three-column exports; blank line after `[Scan points]` tolerated.
- Field splitting: whitespace-separated decimal-comma rows (`4000,5 95,1`) and comma-plus-space CSV (`4000.0, 95.1`) were split wrongly; fixed.
- FTIR: files without signal metadata default to absorbance (desktop behaviour) instead of blocking conversion.
- FTIR / DRS: uncompressed JCAMP-DX (`##XYDATA=(X++(Y..Y))` with XFACTOR/YFACTOR, `##XYPOINTS`); compressed ASDF JCAMP gives a clear message.
- DRS: three-column files accepted; unknown Y units with values > 1.05 treated as % reflectance (desktop); x values ≤ 10 without XUNITS rejected as ambiguous eV (desktop) instead of being treated as nm; `1/CM` XUNITS recognised.
- DRS / FTIR: signal denominator now automatic (1 for fractions ≤ 1.05, else 100), as the desktop reader. v1.4 divided fractional reflectance by 100, giving wrong Kubelka–Munk and Tauc values.
- BET: combined adsorption + desorption isotherms are split at maximum P/P0 (desktop default) instead of being rejected; header rows and extra columns accepted.
- TGA: non-increasing time column rejected (desktop check).

Analysis
- DRS: "Auto-fit selected" / "Auto-fit all" buttons, a direct port of the desktop `automatic_tauc_fit` (ranked rising-edge windows). Identical Eg, window, point count, candidate count and spread to desktop v101 on three test spectra.
- BET: Rouquerol consistency checks reported with each fit (n(1−p) increasing, 1/(√C+1) inside the range, ±20 % consistency with the isotherm); invalid ranges are flagged.

Display
- Plots get a 4 % vertical margin; flat tops and baselines (e.g. gas plateaus, DRS saturation) no longer sit on the frame.

Robustness
- Project files: sample colours validated (no HTML injection through a crafted project), missing fields defaulted, TGA/XRF projects checked; cached TGA analysis no longer stored in saved projects.
- File dialog accepts `.xye .ras .jdx .dx .jcamp .prn .log`.

Verification: `node selftest.js` (32 checks, 20 new); headless Chrome smoke test opening a synthetic file in all nine studios plus magnetic, with every plot mode and channel: no page or console errors. Not tested: real instrument files, and the deployed GitHub Pages site.

Independent static web application. AiSight Desktop v101 was used as the read-only reference. Warm eggshell default; soft graphite alternate. All processing is local JavaScript; no AI Vision, AI Plot Studio, server, telemetry, or external runtime packages. This is a partial desktop migration, not an identical port.

## Install on GitHub Pages
Extract this ZIP. Upload all root files (including new `thermal.js`, `chart.js`, `layout.js`) to `plotbench-101/PlotBench-101` on the `main` branch, replacing existing names. The optional hidden `.nojekyll` file skips Jekyll. Keep Pages source `main / (root)`. Commit changes, check Actions for successful Pages deployment and open https://plotbench-101.github.io/PlotBench-101/?v=1.4.1#home. CSS and JS URLs carry the release version to reduce stale asset caching. Do not upload unpublished measurement data. For local launch open `index.html` in a browser.

## Layout revisions
At laptop and desktop resolutions, a compact header and toolbar, separate scrollable vertical navigation / content panels and responsive live plot canvases replace the large fixed-aspect template. XRD/FTIR have data manager dialogs, editable legend cards, bottom range/offset/smoothing/line controls; TGA has the desktop-like analysis range above dual mass and DTG plots, sample properties at left and mass-loss events at right. DRS defaults to three panels with sample-specific fitting limits and band-gap table. XPS has region filter, raw/peak-height/peak-area display normalization, manual BE shift and numeric axis limits. PL has emission and lifetime modes; XRF has map and channel selection; BET has a fitting panel and right results; Emerson has conversion/baseline controls and right results; SEM/TEM has manual tools above the image and a separate measurements panel; magnetic has compact full-height layout with the v1.2 engine unchanged. Figure exports still have white backgrounds. Display canvas adapts to viewport; figure-size settings control PNG export dimensions for nine specialist studios.

## New TGA scientific analysis
`thermal.js` adapts the v101 heating branch and multiscale DTG algorithm: sustained cooling reversal, duplicate temperature averaging, uniform grid, local quadratic smoothing, robust derivative noise estimates, candidate prominence, peak separation, valley boundaries and minimum step loss. It is not a bit-identical SciPy implementation. Full-range automatic steps appear immediately after import; Analysis tab provides sensitivity, smoothing, min-loss, manual prominence, edge fraction and separation controls. Select an event to highlight its interval and draw a loss bracket. The analysis range filters fully contained events (partial events are omitted); the detector itself uses the full heating branch. Loss and residue are relative to initial mass. Export event table or processed mass/DTG curves to CSV. No actual user files tested. Synthetic trace compared directly to desktop v101 detect_mass_steps: browser 14.933478/29.456208 percentage points, desktop 14.937686/29.456208. Same two peak temperatures 149.8/400.05 °C. Difference in event boundaries can occur; validate actual data before publication.

## What is not yet equivalent to the desktop
All modules still have partial feature parity. XRD: no phase database/CIF search or full AsLS and peak-finding workflow; simple local peak labels, isolated-peak Scherrer only. FTIR: no chemistry assignment/vibration library or AsLS baseline. DRS: manual sample-specific fitting only; no auto-fit/draggable limits; overview CSV exports raw/KM or absorption proxy/Tauc, not a fit report. XPS: display normalization uses measured signal for all components; no complete fitted metadata/peak-shift comparison, no reference normalization or detached panels; CSV remains raw measured data rather than display transformations. TGA: no complete desktop styling, manual boundary editing, group filtering or all fitting options. PL: no EEM, multiexponential or IRF fitting. XRF: no advanced maps or ROI. BET: no native SMP/Excel or pore-size calculations. Gas: first ppm channel and constant baseline only, not baseline anchors. SEM/TEM: manual tracing only, no EDX/advanced morphology; no AI. Magnetic: linear Curie–Weiss only; no modified model, full styling or all desktop unit controls. No Origin automation or PowerPoint exports. All instrument variants and advanced controls require further verification. No automatic dataset persistence; save local projects. The desktop ZIP was not modified.

## Verification
Node syntax and 12 grouped numerical/reader checks (`node selftest.js`). Chromium in-memory loaded application at 1366×768 and 1680×950: all 11 routes visible, no document overflow, no page errors. Nine specialist synthetic uploads, PNG downloads, XRD/FTIR dataset manager and rename, DRS mode changes, theme, retained datasets; two-step TGA event table and row highlight. Direct localhost navigation blocked by administrator; actual GitHub deployment not tested. Browser screenshots were generated from the packaged HTML/CSS/JS injected into Chromium (not AI images). Comparison images are supplied separately, not part of the production site.
