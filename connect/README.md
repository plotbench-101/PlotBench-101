# XPS support (native host update)

XPS revision 18 uses the same v0.5.0 browser extension protocol; no extension reupload needed. Download the updated Windows companion after its build completes. XPS graphs export by panel, with editable source/processed/display channels, reversed binding energy, colors and sample names. Exact fills and labels are not included. Real Origin integration testing pending.

# v0.5.0 / XRD r41

Extension presence is checked with a lightweight page handshake (1.5 s timeout) without launching the native host. The local portable connector is the default visible option and the native extension is optional. Native diagnostics are user initiated. Workbook long names use sample names and graph long names use the custom graph title or XRD - PlotBench. Origin still chooses internal short identifiers. Re-download the companion executables after a successful Windows build to obtain the naming fix. Upload v0.5.0 to the existing store draft; no new permissions.

# Official Chrome onboarding

The official extension ID is ikligglaefaeipkikmdcmeakinlidhfo. Version 0.4.0 adds a page-initiated native host check. Upload the new ZIP from the Windows workflow artifact to the existing store draft before submitting. Public setup download, demo data, reviewer instructions and privacy policy are linked from XRD Studio. The store listing is not yet approved. The local companion is retained as a fallback.

# Extension-free Windows beta

Download [PlotBench Connect](https://github.com/plotbench-101/PlotBench-101/releases/download/connect-local-beta/PlotBench_Connect.exe) after the release build succeeds. Open the portable companion, then use XRD Studio > Export to Origin > Check connection. Approve browser local network permission and the pairing dialog in the companion. Each export requires local confirmation. Close the companion when finished; it does not install a service or autostart. The executable is unsigned during beta. No extension, Python, PowerShell, account or manual ID is required. Origin license and end-to-end browser compatibility still need Windows testing. The browser-extension fallback is retained, including COD search.

Security: IPv4 loopback only, exact Host and Origin checks, explicit custom request header, per-process random token, bounded body size, native schema validation, no arbitrary commands, no data logging, local confirmation for pairing and every export. Other pages hosted on the same GitHub Pages origin are not distinguished by CORS; local confirmation remains mandatory. Browser local access policies may block the connection.

# PlotBench Connect — Windows beta

## Graphical setup (preferred)
Download the Windows beta artifact from [Actions](https://github.com/plotbench-101/PlotBench-101/actions/workflows/connect-windows.yml) after a successful run. Extract the ZIP and open PlotBench_Connect_Setup.exe. This unsigned beta is for trusted testers only; no administrator, Python installation or PowerShell script is required. Respect institutional application-control policies.

Install or reload the unpacked extension from connect/extension (Chrome or Edge developer mode is still needed until the extension is published). Keep the original unpacked folder if you want to retain its ID. Setup tries to detect the installed extension ID from local browser profiles; paste it if not found. Click Install / repair, then Check host. In the browser extension popup click Check native connector. Test a disposable Origin project with the XRD export button. The setup checks native host availability, not Origin licensing. Actual Origin integration requires a licensed Origin 2021+ installation and has not been verified by the CI runner. The setup also offers native connector removal. Browser store publication and signing are pending.

# PlotBench Connect 0.1 — development prototype

Windows + Chrome + a licensed Origin/OriginPro installation supporting external Python automation. No store publication, signed installer or Windows integration test yet.

## Install for testing
1. Download the repository ZIP from the green Code button; extract it.
2. Open chrome://extensions, turn on Developer mode, select Load unpacked, choose the connect/extension folder.
3. Copy the extension ID (32 letters). Keep this folder in place.
4. Install 64-bit Python 3 (with py launcher) if needed. Open PowerShell in connect/native. Run:
   powershell -NoProfile -File .\install.ps1 -ExtensionId YOUR_EXTENSION_ID
   If local policy prohibits scripts, consult your IT administrator; do not bypass institutional restrictions.
   The script creates an isolated build environment, installs originpro and PyInstaller, builds a console native host, copies it to LocalAppData, and registers the host for the current Windows user. No administrator access expected unless IT policies require it.
5. Reload the extension and click its popup > Check native connector. This checks native messaging and package availability, not Origin licensing.
6. Open https://plotbench-101.github.io/PlotBench-101/modules/xrd/?v=25, add patterns, choose a line layout, click Export to Origin > Send to Origin, approve the confirmation.
7. Origin should create new editable worksheets and a graph. Inspect colours, order, custom labels, displayed coordinates and axes. The host detaches; no project is automatically saved or overwritten. If Origin is already open, automation may use a separate or existing session depending on the installed Origin version. Test on a disposable project first.

## Scope
Supported: overlay, manual/auto stack, focus line curves; raw, processed and exact displayed XY columns; graph colour and axis range/tick mapping; best-effort line width and legend labels. Not implemented: full visibility mapping, exact graph geometry, font styling, phase markers, peak labels, heatmap, waterfall and panel export. No file-import handler for .pbplot yet; download is a portable data fallback. No automatic reconnect or project replacement.

Native messages limited to 60 MB and two million total XY pairs. No arbitrary commands, network listener or external service. Explicit confirmation on each export. Browser extension restricted to PlotBench URL; host registration uses exact extension ID. Native host validates schema and numeric data before invoking Origin. Only user-approved source code/builds should be installed.

Uninstall: run uninstall.ps1 and remove the extension in Chrome. To distribute later, publish the extension, register its store ID, and package/test/sign a prebuilt Windows connector.

References: https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging ; https://docs.originlab.com/externalpython/ ; https://docs.originlab.com/python/examples/graphing/

## v0.2: COD search
Reload the unpacked extension from the updated source and approve the COD host permission. The website first attempts direct COD access and uses the extension only if needed. No Windows native host is needed for COD. Only public search terms and CIF identifiers are transmitted; raw experimental data stays local. Manual CIF import remains available. Online browser/CORS and Origin integration tests remain pending.
