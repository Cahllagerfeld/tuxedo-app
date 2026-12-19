# 0003: One Todo file per window, opened like a document

A window shows one Todo file, chosen with File > Open… or File > Open Recent. On startup the most recent file opens again; if it cannot be read, the window shows an empty state with Open….

- There is no catalogue of named files: the app's only own data is the Recent files list.
- Nothing about a file is stored outside it (no names, colors, saved Queries or view settings).
- Undo is one step and belongs to the open file; opening another file clears it.
