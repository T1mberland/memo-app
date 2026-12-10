# Vault access

Memo opens local folders in desktop Chromium through the File System Access API.
The directory handle persists in IndexedDB. Notes are ordinary Markdown files
edited in place.

A guarded save compares disk contents with the last loaded or saved version
before writing and again before committing. If the file changed or disappeared,
the draft stays in the editor and autosave pauses. A review dialog shows both
versions and accepts a manually merged draft. Memo checks disk contents again
when saving that merge. Native writers can still race the final commit.

Settings stores vault-relative destinations for new notes and image attachments. Missing folders are created on use. Dropped attachments get unique filenames.

Attachment location can be the root, a specified vault folder, the current note folder, or a subfolder relative to the note.

Vault preferences and sidebar state are stored in .memo/settings.json.
Memo seeds a missing settings file from legacy browser settings. An existing
settings file takes precedence. Browser storage retains the folder handle
and whether the app should reopen it on launch.

# Tasks

- [x] VAULT-001 Keep only the local-folder backend
- [x] VAULT-002 Preserve both versions when an external edit conflicts with a save

- [x] VAULT-003 Set default folders and import image attachments

- [x] VAULT-004 Select attachment folder relative to the current note

- [x] VAULT-005 Save preferences in the vault
