# AiSight Web v1.1_online
Independent static browser application, upgraded from supplied v1.0_online. Desktop v101 remains untouched. No AI Vision, external packages, APIs, telemetry or scientific data uploads. All calculations run locally in JavaScript.

## Launch
Extract ZIP. Open index.html in Chrome/Edge/Firefox, or optionally serve with `python -m http.server 8000` and open http://localhost:8000. No Python required for hosting. Create a public GitHub repository named AiSight-Web. Upload extracted contents at repository root (including .nojekyll). Commit to main. Settings > Pages > Deploy from a branch > main > /(root) > Save. Check Actions and Settings > Pages for published URL, usually https://YOUR-USERNAME.github.io/AiSight-Web/. Do not upload unpublished experimental data or desktop archives. Decide source licence before public distribution.

## New in 1.1
Responsive compact dashboard, theme toggle, scrollable desktop controls, separate in-memory plot workspaces, customizable plot pixel dimensions, JSON plot project saving/reopening, JSON microscopy projects including original image, calibration and contours. Save projects before closing/reloading; no automatic disk persistence. Geometry code separated into geometry.js. Circle, ellipse and rotated rectangle approximations with preview (yellow original, blue fitted), accept original, accept fitted, discard. Edge snapping remains optional. Freehand mode commits immediately; disable edge snapping for unchanged contours. Shape approximations use arc-length resampling and principal-axis extent or average-radius estimates, not validated least-squares fitting. Review results.

## Existing functionality
Ten non-microscopy modules remain generic two-column XY plotting (no specialist algorithms yet). Multiple series, min-max normalization, offset, reverse axes, PNG/raw CSV. SEM/TEM manual calibration, freehand, edge snapping, remove, undo, histogram, area, equivalent diameter, maximum contour-point Feret, CSV and annotated PNG. Rejects overlapping outlines. PNG/JPEG recommended; TIFF support browser-dependent. 25 MP limit. No EDX, core-shell, pore analysis, Origin automation, Excel/PPT/SVG exports yet. No service worker. Website access requires internet; open local extracted copy for offline use.

## Verification
Node syntax checks and synthetic circle/ellipse/rectangle smoke tests passed. Browser runtime checks blocked by container administrator policy for file and localhost URLs; visual and interactive verification on user hardware remains necessary. Experimental scientific software; verify calculations before publication.
