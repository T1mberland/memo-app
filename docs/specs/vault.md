# Vault access

Memo opens local folders in desktop Chromium through the File System Access API.
The directory handle persists in IndexedDB. Notes are ordinary Markdown files
edited in place.

A guarded save compares disk contents with the last loaded or saved version
before writing and again before committing. If the file changed or disappeared,
the draft stays in the editor and autosave pauses. A review dialog shows both
versions and accepts a manually merged draft. Memo checks disk contents again
when saving that merge. Native writers can still race the final commit.

# Tasks

- [x] VAULT-001 Keep only the local-folder backend
- [x] VAULT-002 Preserve both versions when an external edit conflicts with a save
