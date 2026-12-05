# PlotBench v1.9.0 online

## v1.9.0 Emerson workspace update
Dedicated conversion, illumination, baseline and yield tabs; direct plot buttons; quantitative results table; time-axis units and tick interval; numeric time range. Desktop screenshot parity is not verified. Other modules are unchanged.


## v1.8.0 repair release
This build preserves the eleven v1.7 analysis modules and all bundled vendor libraries. Upload the entire extracted archive into the existing repository root. Do not upload the ZIP itself.

- SEM/TEM: image fit and zoom, visible calibration line, nm/µm calibration input, collapsible segmentation options, permanently accessible analysis/cancel and manual tools, histogram controls beside measurements, manual-versus-automatic provenance preserved across undo and project reopening, overlapping automatic outlines skipped when manual outlines already exist. Automatic segmentation uses a same-origin Web Worker on GitHub Pages; a small-image synchronous fallback is available if workers cannot load. Browser-native image decoding remains the limit for TIFF; export lossless PNG when TIFF is unsupported.
- All studios: more responsive workspace panels and import status, import and project loading retain their original module when navigation occurs during asynchronous reads, XRF projects can retain XYZ rows, XPS region tabs wrap. Scientific algorithms otherwise retained.
- Appearance: 65% brightness and #557EBD accent on first use or Reset to defaults; existing browser preferences remain respected.
- GitHub Actions: regression tests run before deployment, generated `_site` is excluded from the copy, and commit-based asset versioning remains enabled. The SEM worker inherits the same version query for its engine script.

### Verification for this release
- `node selftest.js`: 46 checks (44 existing plus manual-outline provenance and worker message-handler equivalence).
- `node --check` on every root JavaScript file.
- Chromium at 1366×768: all 11 routes opened; 9 specialist studios imported representative data, navigated sidebar tabs and available plot selectors, and generated nonempty CSV, PNG and JSON payloads; XRD/FTIR dataset managers and XPS N 1s/O 1s switching worked. SEM synthetic image: fit, calibration, manual tracing, automatic segmentation, undo, exports and project reopening passed. Magnetic: fixture import, styling and fit. Appearance reset passed. No page errors in the browser interaction run.
- Browser navigation to local HTTP and file URLs was blocked by the test environment. The browser test therefore injected the actual packaged assets in order, and used the small-image fallback for SEM; the worker handler was separately exercised in Node. Actual GitHub deployment and worker URL loading were not verified. The optional smoke test is `tests/browser_smoke.py` (install `playwright` and `Pillow`, then `playwright install chromium`; optionally set `PLOTBENCH_CHROMIUM` to a system Chromium executable).
- Real instrument files, TIFF variants, live COD requests, every analysis parameter combination, and actual PPTX/Origin imports were not exhaustively tested for this release. Historical parity claims below describe prior versions, not new independent verification.

## v1.7.0: remaining desktop v101 features, each checked against the desktop Python code
- **XRD phase identification** (new `phase.js`, `phaseui.js`, *Phase ID* tab): desktop CIF reader with symmetry expansion, kinematic reference patterns (form factors, Debye–Waller, Lorentz-polarisation, hkl grouping), zero-shift matching, figure of merit, candidate de-duplication, top-N ranking, reference sticks, matched-peak circles, hkl labels and a text report. Two sources: *Search COD (online)* queries the Crystallography Open Database directly from the browser; *Add CIF files* + *Match loaded CIFs* works fully offline with your own CIFs. If the COD server refuses browser requests, the page says so and points to the CIF route. Patterns, hkl and scores are identical to the desktop (rutile, NaCl, 1e-15).
- **FTIR band assignments** (new `ftirlib.js`, *Bands* tab): the desktop's 29-band library with colours, chemistry profile (12 elements/groups) with filename suggestions that are never applied automatically, best-match labels on peaks, shaded reference bands, click-to-identify candidates (±8 cm⁻¹), peak CSV with assignments.
- **XPS reference normalisation**: the 11 desktop normalisation modes, scope, baseline-to-zero, difference/ratio/percent comparison to a reference spectrum, desktop background estimate (22 factors identical).
- **TGA manual boundaries and groups**: typed or click-to-add regions, net loss, relative option, copy automatic steps, group filter and sorting, export with manual rows (identical to desktop `interval_values`).
- **XRF regions of interest** (`xrf.js`): normalisation, outlier rejection, Gaussian/median smoothing, Currie LOD, channel ratios, threshold mask, ROI statistics (drag on the map), relative ROI, line profiles, CSV (identical to desktop to 1e-15).
- **BET pore analysis and native imports** (`bet.js`): Micromeritics SMP binary and Excel report import (vendored SheetJS), simple xlsx tables, free-space correction, IUPAC classification, t-plot (Harkins–Jura / Broekhoff–de Boer), Dubinin–Radushkevich, BJH and Dollimore–Heal pore-size distributions, total pore volume; three isotherms identical to the desktop (≤ 1e-14).
- **SEM/TEM automatic particle analysis** (new `sem.js`, `semui.js`): the desktop segmentation pipeline: Gaussian/median denoising, top-hat or Gaussian background removal, Otsu/Li/Triangle/manual thresholds with sensitivity and hysteresis, closing/hole filling/opening, distance-transform + h-maxima markers + watershed splitting, edge exclusion and area limits, with 9 desktop presets. Detected particles become editable outlines next to traced ones. Measurements per particle: area, ECD, max/min Feret, ellipse axes, perimeter, aspect ratio, elongation, circularity, solidity, convexity, eccentricity, orientation, polygon vertices, shape class, extent, minimum-area rectangle, nearest neighbour; distribution statistics (mean ± SD, D10/D50/D90, span, CV) and a selectable histogram. Thresholds, particle counts and every measurement are identical to the desktop on 10 test cases.
- **PowerPoint and Origin export**: every studio's Export page has *PowerPoint slide (.pptx)* (figure at the chosen figure size plus the results text; vendored PptxGenJS, loaded only when used) and *Origin-ready table (.csv)* (one X/Y column pair per curve, with Long Name, Units and Comments header rows). SEM/TEM and magnetic pages also have PowerPoint export.
- Fixed: the magnetic page had two `magModel` selects with the same id.
- Verification: `node selftest.js` 44 checks (new: phase ID, FTIR library, SEM/TEM, Origin table). Headless Chrome exercised 862 controls on every tab of the nine studios: no page errors. Export files opened with python-pptx and LibreOffice.

### Still different from the desktop (cannot run in a browser, or not yet ported)
- AI Vision / MobileSAM / AI Plot Studio, EDX studio and the SEM rod, nanoparticle, ring and spike detectors.
- Direct Origin automation (the desktop drives Origin through `originpro`); the web version writes Origin-ready CSV instead.
- XRD reference patterns always use the built-in kinematic calculator (the desktop uses pymatgen when installed). Scores can differ slightly for complex structures.
- COD online search depends on the COD server accepting browser (cross-origin) requests; CIF files always work.

## Vendored libraries (`vendor/`)
- SheetJS Community Edition 0.20.3 (`xlsx.full.min.js`, Apache-2.0), only loaded for Excel imports.
- PptxGenJS 4.0.1 with JSZip 3.10.1 (`pptxgen.bundle.js`, MIT), only loaded for PowerPoint export.
Licences are in `vendor/`.

## v1.6.2: desktop v101 ports, checked numerically against the desktop Python code
- Gas evolution (new `gas.js`): the desktop `emerson_plotter.analyse` pipeline. Automatic product-channel choice and light-period detection; Savitzky–Golay / moving-average / median smoothing; six baseline methods (baseline points clicked on the plot or typed, none, pre-light offset, linear and polynomial through pre/post windows, asymmetric least squares); whole / light-periods+tail / custom integration; total evolved, average, peak and steady-state rates, 3σ detection limit, cumulative plateaus, apparent quantum yield; flow reference states, dilution correction, per-gram units; desktop diagnostic notes; Concentration+baseline / Rate / Cumulative views; full CSV. 28 option combinations agree with the desktop to ≤ 1e-7.
- BET: desktop `bet_analysis` (Auto, BETSI, Rouquerol AutoFit, IUPAC standard, Manual) with minimum points, R² and criterion-4 tolerance; Rouquerol criteria as desktop `_bet_eval`. Identical method, window, nm, C, criteria and warnings on 10 desktop cases.
- Magnetic: Modified Curie–Weiss (χ0 + C/(T−θ)) besides the linear fit, fit curves on χ, χT and 1/χ plots; matches desktop `fit` (θ within 1e-4 K).
- PL: EEM map view (heatmap with colour scale) for EasyTau matrices; multi-exponential TRPL fitting (new `pl.js`, desktop `fit_decay`): 1–4 components, Poisson / weighted / plain least squares, background, measured-IRF reconvolution (column 4), τ ± error, amplitude and intensity fractions, ⟨τ⟩amp and ⟨τ⟩int, reduced χ², AICc, log/linear view with components. 1- and 2-component fits identical to the desktop (SciPy) to 4 decimals.
- XRD / FTIR (new `spectra.js`): Savitzky–Golay smoothing as SciPy `savgol_filter` (≤ 1e-11), AsLS baseline as desktop `asls_baseline` (≤ 1e-7) with log10 λ slider, FTIR linear baseline and negative peaks, peak labels from SciPy `find_peaks(prominence)` (identical peak indices). FTIR peak labels on by default, as desktop.
- Every control in all nine studios exercised in headless Chrome (888 controls, all tabs, sliders at min/mid/max, invalid numbers): no page errors.
- `testdata/` holds the synthetic files used by `node selftest.js` (38 checks).


## Upload and automatic updates (new)
1. Upload ALL files and folders in this ZIP (including `vendor/` and `testdata/`) to `plotbench-101/PlotBench-101` (branch `main`), including the hidden `.github/workflows/pages.yml` and `.nojekyll`.
2. One-time: repository Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. Every later upload/commit to `main` redeploys automatically and stamps all CSS/JS links with the commit ID, so visitors always get the newest scripts; no more manual `?v=` changes. Progress: the repository's Actions tab. The shareable link stays https://plotbench-101.github.io/PlotBench-101/

## v1.6.1 fixes (on top of v1.6)
- Default appearance: light (brightness 100 %, white panels) with blue accent #3B6FD4; saved-preference key renewed so the new default applies once. Appearance dialog unchanged otherwise.
- XRD/FTIR offset now as in desktop v101: fraction (0–1.5) of the largest visible curve span; works with Normalize (previously raw counts gave flat lines).
- PL: EasyTau multi-column files open as EEM matrices (excitation-column selector; spectrum per column) instead of being rejected; empty trailing columns no longer misclassify emission files; [m] x-units converted as desktop.
- XPS reader: rows kept when a component column is blank; extra K.E./B.E. axis columns not drawn as components; Y autoscale follows the zoomed BE window; plot margin.
- All v1.4.1 parity fixes merged: gas timestamps (8 desktop formats), all ppm/ppb/% channels, desktop flow defaults (10 mL/min, 22414 mL/mol) and dilution correction, total evolved; XRD .xye/.ras/3-column; decimal-comma splitting; FTIR default absorbance; JCAMP AFFN; DRS auto denominator, ambiguous-eV check, desktop auto Tauc fit; BET combined-isotherm split and Rouquerol checks; project-file validation; plot margins.
- Tests: `node selftest.js` 33 checks. Not yet complete: full module-by-module desktop parity (in progress), EEM heatmap view.

## Previous notes (v1.6)

Independent static web application. AiSight Desktop v101 was used as the read-only reference. Warm eggshell default; soft graphite alternate. All processing is local JavaScript; no AI Vision, AI Plot Studio, server, telemetry, or external runtime packages. This is a partial desktop migration, not an identical port.

## Layout revisions
At laptop and desktop resolutions, a compact header and toolbar, separate scrollable vertical navigation / content panels and responsive live plot canvases replace the large fixed-aspect template. XRD/FTIR have data manager dialogs, editable legend cards, bottom range/offset/smoothing/line controls; TGA has the desktop-like analysis range above dual mass and DTG plots, sample properties at left and mass-loss events at right. DRS defaults to three panels with sample-specific fitting limits and band-gap table. XPS has region filter, raw/peak-height/peak-area display normalization, manual BE shift and numeric axis limits. PL has emission and lifetime modes; XRF has map and channel selection; BET has a fitting panel and right results; Emerson has conversion/baseline controls and right results; SEM/TEM has manual tools above the image and a separate measurements panel; magnetic has compact full-height layout with the v1.2 engine unchanged. Figure exports still have white backgrounds. Display canvas adapts to viewport; figure-size settings control PNG export dimensions for nine specialist studios.

## New TGA scientific analysis
`thermal.js` adapts the v101 heating branch and multiscale DTG algorithm: sustained cooling reversal, duplicate temperature averaging, uniform grid, local quadratic smoothing, robust derivative noise estimates, candidate prominence, peak separation, valley boundaries and minimum step loss. It is not a bit-identical SciPy implementation. Full-range automatic steps appear immediately after import; Analysis tab provides sensitivity, smoothing, min-loss, manual prominence, edge fraction and separation controls. Select an event to highlight its interval and draw a loss bracket. The analysis range filters fully contained events (partial events are omitted); the detector itself uses the full heating branch. Loss and residue are relative to initial mass. Export event table or processed mass/DTG curves to CSV. No actual user files tested. Synthetic trace compared directly to desktop v101 detect_mass_steps: browser 14.933478/29.456208 percentage points, desktop 14.937686/29.456208. Same two peak temperatures 149.8/400.05 °C. Difference in event boundaries can occur; validate actual data before publication.

## Verification
Node syntax and 12 grouped numerical/reader checks (`node selftest.js`). Chromium in-memory loaded application at 1366×768 and 1680×950: all 11 routes visible, no document overflow, no page errors. Nine specialist synthetic uploads, PNG downloads, XRD/FTIR dataset manager and rename, DRS mode changes, theme, retained datasets; two-step TGA event table and row highlight. Direct localhost navigation blocked by administrator; actual GitHub deployment not tested. Browser screenshots were generated from the packaged HTML/CSS/JS injected into Chromium (not AI images). Comparison images are supplied separately, not part of the production site.

## v1.5 update
Global Appearance dialog: brightness defaults to 65%, accent #557EBD, preferences saved locally when browser storage is available. Figure canvas backgrounds remain white. Dedicated XPS region selection, normalization, four axis controls, curve visibility, display shift, overlay/stacked/region panels, fitted peak shift table and plotted-curve CSV. CasaXPS metadata parsing adapted from v101. Reference-image style extraction, reference normalization, detached windows and full desktop feature parity remain outstanding. XPS fit metadata is not refitted. Chromium tests used injected application assets at 1366 × 768 and synthetic CasaXPS data, not live GitHub deployment; 12 existing numerical test groups passed. Upload all root application files to existing repository; no server or AI vision.

## v1.6 XPS region tabs
Clickable region buttons replace both region selectors. Known orbital suffixes are grouped (e.g. Mo 3d 5/2 → Mo 3d); raw header is retained in originalRegion. Region-specific settings are stored in the project state. The dataset list and visibility actions follow the active region. Other modules are unchanged.
