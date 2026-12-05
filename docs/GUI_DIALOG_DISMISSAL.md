# Shared dialog dismissal — GUI standard addendum

Applies to PlotBench launcher, XRD, FTIR and subsequent modules. Use the shared `dialog-dismiss-v1.js` helper for HTML dialogs. A primary pointer press and click both outside the dialog rectangle dismiss the dialog; dragging from inside to outside does not dismiss. Escape has the same cancellation semantics. Retain accessible explicit close/cancel controls. Native OS pickers, file dialogs and browser unload warnings are controlled by the browser/OS, not this helper.

- Live settings (appearance, dataset manager): retain already applied changes.
- Staged settings (axis, signal type, units): close without applying pending changes.
- Read-only help, peak tables, reference tables: close.
- Duplicate file conflicts: stop remaining import through existing cancel handler; retain completed imports; never choose skip/replace/keep automatically.
- Return-to-launcher confirmation: stay in workspace; never discard automatically.
- Origin confirmation: close without sending; do not imply cancellation of an already submitted native operation.
- Context menus and inline help: close on outside click or Escape, no action selected.

Acceptance: test click outside, Escape, click inside, drag across boundary, scroll, native select/color interactions, duplicate import cancellation and launcher stay. Never dismiss by triggering destructive or confirm actions. Syntax checks are not live interaction tests.
