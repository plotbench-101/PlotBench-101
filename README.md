# PlotBench v1.3_online
Static browser application, independent of AiSight Desktop v101. Default warm eggshell; alternative soft graphite. All calculations run locally in JavaScript. No AI Vision, external services or data upload.

## Deployment
Extract ZIP and upload all root files to the existing GitHub repository plotbench-101/PlotBench-101, replacing old files. Commit to main. Pages source stays main / (root). After successful Pages deployment visit https://plotbench-101.github.io/PlotBench-101/?v=1.3#home. Assets use versioned URLs to reduce stale caching. Do not upload unpublished research data.

## Implemented scope (partial desktop parity)
Nine former XY previews now open specialist workspaces with top toolbar, editable sample table, selection, visibility, color, analysis and styling tabs, per-sample analysis parameters, canvas and CSV/PNG/project exports. XRD: PANalytical angle/intensity and two-column input, isolated peak FWHM/Scherrer. FTIR: #DATA reader and measured-signal conversion. DRS: JASCO XYDATA, KM, direct/indirect Tauc manual linear fit. XPS: CasaXPS CPS and named components. TGA: PerkinElmer corrected mass %, DTG and manual loss interval. PL: emission/lifetime, single exponential log-space fit. XRF: tab-separated Motor-x/y maps, numeric channel choice. BET: increasing adsorption branch two-column STP uptake, manual N2 BET fit. Gas: first XStream ppm channel or two-column time (minutes)/ppm, constant baseline, flow rate conversion. Magnetic susceptibility and manual SEM/TEM inherited from v1.2; magnetic.js and geometry.js unchanged. Publication canvases white.

## Limits
Not a full desktop port. No XRD phase search, FTIR assignments, auto or draggable Tauc fit, XPS fitted peak metadata/element comparison, automated TGA step detection, PL EEM/multiexponential/IRF, advanced XRF maps/ROI, SMP/Excel or pore distribution, multi-channel gas/baseline anchors, EDX, advanced microscopy modes or direct Origin/PPT automation. No desktop parity claim. CSV exports transformed data, not style offsets/normalization; XPS CSV measured data only. Instrument-specific file variants and real datasets require validation. Verify scientific results independently. No automatic persistence; save local projects. 

## Verification
Node syntax checks for scripts; 11 synthetic reader/numerical checks (`node selftest.js`). Chromium in-memory HTML/script test: all 11 routes, 9 specialist synthetic file uploads and analysis/style tabs, retained datasets, DRS mode switch and theme toggle; no page errors. Direct file navigation blocked by environment administrator, so deployed GitHub Pages runtime not tested. No actual user instrument files included in tests. Desktop archive unchanged.
