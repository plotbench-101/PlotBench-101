# PlotBench v1.2_online
Independent browser edition of the scientific workspace. AiSight Desktop v101 is a read-only reference and is unchanged. No AI Vision, server-side calculations, telemetry or external packages. Dark default; Light mode button switches to light and becomes Dark mode.

## Upgrade existing GitHub Pages site
Extract the ZIP and upload all application files at the root of plotbench-101/PlotBench-101, on main. Replace matching filenames; add magnetic.js. Commit changes. Keep Settings > Pages > Deploy from a branch > main > /(root). Check Actions for successful deployment and refresh https://plotbench-101.github.io/PlotBench-101/ with Ctrl+F5. .nojekyll is optional for these plain static files. Do not upload research data or desktop source archives. Local test: open index.html in Chrome/Edge/Firefox.

## Status
Magnetic susceptibility: dedicated desktop-inspired toolbar, sample table, analysis/styling tabs, header-based MPMS reader ([Data], Temperature (K), Magnetic Field (Oe), Moment (emu)), metadata mass and molar mass, corrections, per-sample fit range, CGS susceptibility, SI molar susceptibility, chiT, inverse chi, effective moment, linear Curie-Weiss fit, individual/2x2/inset plots, temperature units, CSV and PNG. White scientific figure background in both UI themes. Modified Curie-Weiss, fit uncertainties, draggable axes/inset, smoothing, additional unit selectors, project persistence and Origin/PPT exports not migrated. Fit is preview quality; inspect values and compare with desktop.
SEM/TEM: retains v1.1 manual calibration, freehand edge/shape snapping, measurements, histogram, CSV/PNG and JSON project. No AI Vision. Shape fits are geometric approximations. EDX and advanced microscopy not yet migrated.
Other nine modules: explicitly labeled generic XY previews, not validated instrument analysis. No specialist migration claimed. Generic reader rejects [Data] instrument blocks to reduce erroneous parsing; other multi-column files still require prior conversion to two-column XY.

## Verification
Node syntax checks and synthetic MPMS header/linear Curie-Weiss test (C=2 cm3 K/mol, theta=-10 K) passed. No actual user MPMS files were supplied in this turn. No interactive browser validation or full desktop parity testing performed. Save projects/exports before closing; magnetic workspace is in-memory only.
