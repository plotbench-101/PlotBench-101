# XPS r24

Sample-only static legend, one representative curve per unique sample. Origin automatic legend updates disabled. Dedicated page band above plot prevents overlap without expanding Y range; frame aspect preserved. Connector 1.4 beta required. Native Origin visual verification pending.

# XPS r23

Compact responsive curve styling groups with nearby numerical inputs and opacity percentage. All existing control IDs and values retained; native exporter r22 unchanged.

# XPS r22

Origin page dimensions are explicitly sized in printer dots, with a centered 82% frame (top margin 6%, bottom 12%) and the actual displayed plot frame aspect ratio. Page ratio and layer occupancy are checked in diagnostic report. Connector 1.3 beta required. Fill and legend routines unchanged.

# XPS r21 layout correction

Analysis table remains collapsed when entering Analysis and closes on leaving it. Reference defaults to first available sample on entry; reference lines and sample shift markers are enabled by default, drawn in Analysis only. Workspace tracks explicit for collapsed/expanded rail, graph height tied to canvas, legacy XPS spacer sizes reset once, reset layout button. XPS native export r20 unchanged.

# XPS r20

Uses desktop v101 workbook-first creation, explicit worksheet dataset range strings, full grouping followed by fill-safe fallback, fill state readback, opacity fallback, page fitting before axis titles, and static compact key with classic legend fallback. Connector 1.2 beta is required for r20. The portable companion exposes Save XPS diagnostic report; report contains operation counts/statuses, not sample names or scientific XY data. Real Origin testing remains required.

# XPS Studio r19

Desktop AiSight v101 xps_origin_export.py adapted for web export: separate fill reference per component, plot-index LabTalk styling, fill-safe grouping and readback, logical static legend, graph frame in cm and fit-page-to-layer, reversed binding energy. Preserves web numerical offsets. Multi-panel layouts remain separate graphs; annotations and peak tables remain separate CSV. Windows/Origin testing pending.

# XPS Studio

Revision 18 adds Origin export through the existing PlotBench Connect v0.5.0 extension or updated portable Windows companion. The native host now supports XPS as well as XRD. Export includes source, processed (without display displacement), and displayed values for selected measured/fit/background/component/residual channels. Separate sample/region panels become separate graphs. Reversed binding energy, colors and numeric axes are mapped; fills, annotations, exact marker styling, and panel geometry are not reproduced. Peak table CSV remains available. No peak refitting or experimental file uploads. Maximum 50 displayed curves and two million XY pairs. Real Origin testing is pending.
