# PlotBench Foundation v1.0

Twelve launcher cards: eight active scientific modules (XRD, FTIR, UV–Vis/DRS, XPS, TGA/DTG, PL, Emerson gas evolution and DataExtract). Four remaining modules are in development. DataExtract revision 1 is a manual-extraction preview. Appearance preferences retain the existing local-storage key and default to 65% brightness and #557EBD accent on a new browser profile. No external dependencies or network requests.

## GitHub Pages
For the clean restart, make a backup branch or tag of the existing repository first. Replace the old website files with the contents of this folder (not the ZIP). Remove obsolete module files and old workflows, especially any workflow referencing selftest.js. In Settings > Pages, choose Deploy from a branch, main, /(root). Commit the files. Alternatively use a new repository to preserve the existing website. No custom GitHub Actions workflow is needed for branch-based Pages deployment.

## Adding modules later
Each approved module can live in modules/<id>/index.html with its own scripts, CSS, tests and optional Python/WASM runtime. Add its relative URL to readyModules in launcher.js only after it passes its tests. Reuse appearance.js and compatible dialog markup for shared settings. Do not copy the old generic analysis engine into this foundation.

## Local preview
Open index.html in a browser, or run `python -m http.server 8000` in this folder and visit http://localhost:8000. No Python runtime is needed by the website itself.
