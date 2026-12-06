# DataExtract Studio — revision 1

Phase 1 (manual extraction) of the supplied 2026-12-06 digitizing specification. User-selected name and directory: DataExtract / modules/dataextract. Launcher based on actual v40, not the spec's older v38.

Implemented: local image file/paste/drop, four-point affine calibration (linear/log/reversed axes), wheel zoom, pan, fit, live cursor magnifier, manual points add/move/delete, row editing, nudge, undo/redo, series reorder/rename/visibility/colour, preview, CSV/TXT/DAT export with separate/combined series, optional flags, sorting, resampling, clipboard copy and local project files. Shared appearance, UI scale, dialog dismissal and resize components.

Verification: executed pure-JS selftest assertions in a JS runtime: 1-degree rotated linear and log calibration roundtrip and midpoint, exact CSV/TXT/DAT strings, resampling. Syntax and literal element reference checks passed, no duplicate IDs. Run `node modules/dataextract/selftest.js` locally for equivalent assertions. Browser workflow, large images, clipboard permissions, export opening in Excel/Origin and runtime network inspection remain unverified.

Not implemented: automatic frame and series detection/extraction, OCR, masks, crop/rotation, multi-point calibration, common X-grid/fixed step export, overlay PNG, metadata comments, robust path tracing and marker splitting. No OCR dependency is included in this phase. No user images committed. Shared UI preferences use the existing PlotBench storage keys; image/project data is not written to localStorage.

Files: index.html, dataextract.css, dataextract-core.js, dataextract-ui.js, selftest.js, README.md. Other modules are unchanged.
