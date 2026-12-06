# PlotBench Origin export standard

Validated visual baseline: XPS r26, user-confirmed. Keep raw, processed and displayed values editable. Create worksheets before graphs. Preserve user-selected frame aspect and numeric ranges; size the page explicitly in printer dots, reserve font-aware margins, and keep legends outside data as static labels using the Origin Python API. Do not regenerate legend on plot visibility changes. Apply module-specific grouping, fills and axis formatting, retain diagnostic readback and explicit connector revision. Do not modify validated module routines when adding another module. XRD r42 adapts this baseline; peak and phase overlays still pending. Test each module in real Origin before declaring parity.

XRD r42 user-confirmed formatting. r43 adds independent native grouping. FTIR r15 reuses the line-spectrum exporter with reversed wavenumber and original/processed/displayed channels. Optional session-only confirmation bypass retains pairing and token checks; unchecked on launch. FTIR reference bands and peak labels pending.

FTIR r15 user confirmed visual output. DRS r16 exports optical and Tauc graphs separately, with existing fitted lines and fit metadata, no new fitting. Portable confirmation checkbox defaults on; initial pairing and request token remain mandatory. No change to native XPS export.

DRS r18 and TGA r10: local batch envelope validated before automation, one host and one Origin connection, no project save. Graph pages and workbooks created separately within the session. TGA full-resolution source/processed data and displayed trace, optional mass-loss analysis worksheet, graph-specific workbooks, session controls. Local connector only for multi-page batches; extension unchanged. Origin runtime validation pending.

2.2 beta: TGA graph names corrected; remaining six module adapters use single-session batch export, graph-specific workbooks, and optional additional numerical tables. XRF/PL map exports are numerical tables, not native color maps. Real Origin testing pending.
