# SEM/TEM Studio r1 — selective browser migration
All processing is local. This is a first usable manual-analysis beta, not parity with the desktop detector. Source reviewed: AiSight v101 sem_particle_studio.py (preset, prepare, threshold_image, split_mask, measurements, register_manual_mask, smart_candidate, fft_data).
- Implemented: image import (browser-supported formats), per-image scale calibration, freehand edge/shape snapping with raw trace restoration, polygon/ROI, rectangle/ellipse/circle/length, local intensity smart selection, pending/accepted review, right-click multi-selection actions, undo/redo, histogram and CSV, PNG, project JSON, Hann-windowed FFT and reciprocal spot spacing.
- Automatic preview: Otsu/manual threshold, box smoothing, 8-connected components, exterior image-edge exclusion and area filters. Pores require surface ROI. Rod preview uses projected aspect ratio. Crowded, faceted, low contrast, porous aggregate and grain modes are experimental and explicitly identified; their desktop watershed, multiscale seed, rod skeleton and facet algorithms are not ported. No false claim of equivalent detection.
- Measurements use polygon projected area/perimeter and Feret-like max/min widths; internal holes and overlap trimming are not yet represented faithfully. Manual selections and automatic proposals must be reviewed. No Origin export in r1; CSV is available. TIFF needs browser-supported decoding or lossless PNG conversion. Automatic detection limited to 4 MP; original resolution manual work up to 16 MP.
- Test: node modules/sem/test-sem.js. Real-image validation and browser UI tests remain required.

## r2 TIFF import
Vendored MIT-licensed UTIF.js from Photopea. Classic TIFF decoding is local; largest image directory selected, original pixel dimensions retained. The analysis uses 8-bit display intensity, including for 16-bit TIFF. BigTIFF and unsupported pixel formats are rejected explicitly. Original file data remains in the project.

## r3 calibration
Conservative bottom-band bright/dark horizontal scale-bar geometry proposals with endpoint tick scoring, candidate cycling, manually entered printed value, editable coordinates, explicit confirmation and 4–16× live pixel magnifier. No OCR yet; no calibration inferred automatically. Test: node modules/sem/test-scale.js.

## r4 precision zoom
Ctrl+wheel zoom anchored under the cursor (5–1600%), normal scroll unchanged, fit reset, and optional docked live magnifier with current trace/overlay outside the main image. Scale calibration retains its floating magnifier when docked view is off. Browser testing still required.
