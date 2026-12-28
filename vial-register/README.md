# Vial Register

Standalone page, not listed on the PlotBench launcher.

Matches the running number on a small vial label (SM-001, SM-002, …) to the full sample name.

- This folder is public and holds only the program. Entries are saved as `samples.csv` in a separate **private** repository, through the GitHub API. Every save is a commit there.
- The page refuses to connect or save if the chosen repository is not private.
- The access key is kept in page memory only. It is never written to browser storage or to a repository. Use a fine-grained key limited to the one data repository, with Contents: Read and write.
- `samples.csv` can be edited on GitHub or in Excel (save as CSV UTF-8). Keep the `id` column. Extra columns are preserved.
- If the file changed elsewhere, the page reloads it and reapplies your change. It stops with a message if the same vial was changed or the number is taken.
