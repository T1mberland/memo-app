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

The calendar button or its configurable shortcut opens today's note, using the
local calendar date and the filename `YYYY-MM-DD.md`. The daily folder defaults
to `Daily`, is configurable per vault, and is created as needed. Opening a
daily note again preserves its contents. The optional daily note template is
applied on creation, using that note’s date. The right sidebar calendar opens
or creates the daily note for any day and marks dates with existing notes.
The vault remembers whether the calendar is open.

From the note title’s actions menu, choose Insert template to pick a Markdown file from the configured templates folder (default
`Templates`) to insert it at the editor selection. Templates support
`{{title}}`, `{{date}}`, `{{time}}`, optional date and time formats, and
the Templater tags `<% tp.file.title %>` and `<% tp.date.now("YYYY-MM-DD") %>`.
The date tag accepts a signed integer day offset, such as
`<% tp.date.now("YYYY-MM-DD", -1) %>`. In daily notes the offset is relative
to the note’s date. Bare date wikilinks from a daily note open or create the
linked daily note in the configured folder.
Template expansion treats all other content as text.

Renaming or moving notes and folders inside Memo updates incoming wikilinks,
note embeds, and Markdown links to local `.md` files. Relative Markdown links
in moved notes are adjusted too. The update preserves aliases and fragments,
skips code and ambiguous wikilinks, and reports notes skipped because of drafts
or write conflicts. Memo scans Markdown files on a move, and writes only notes
whose text changes.

Vault preferences and sidebar state are stored in .memo/settings.json.
Memo seeds a missing settings file from legacy browser settings. An existing
settings file takes precedence. Browser storage retains the folder handle
and whether the app should reopen it on launch. When restoring tabs, Memo starts
reading the likely active note and loading the editor while scanning the file tree.
Vaults and sibling folders scan in parallel through a shared queue with
at most 16 concurrent disk operations. Name and manual sorting list paths
without reading file timestamps. Date sorting loads timestamps as needed.

Use Add vault folder to open additional folders alongside the primary vault.
Tabs and search cover all folders; same-named notes remain separate. New notes default to the primary vault unless created from a specific folder.
Attachments and Daily Notes default to the active note’s vault (or the primary
vault if no note is open). The calendar can target another vault. Workspace
preferences live in the primary vault. Remove a secondary folder from its row
without deleting its files. Folder handles are remembered by the browser.

Local PDFs appear in the file tree and open as tabs with the browser’s PDF
viewer. Markdown links and wikilinks to PDFs open the same viewer. The viewer also offers opening the PDF in a new browser tab and downloading it.

# Tasks

- [x] VAULT-001 Keep only the local-folder backend
- [x] VAULT-002 Preserve both versions when an external edit conflicts with a save

- [x] VAULT-003 Set default folders and import image attachments

- [x] VAULT-004 Select attachment folder relative to the current note

- [x] VAULT-005 Save preferences in the vault

- [x] VAULT-006 Open today's Daily Note from a configurable folder

- [x] VAULT-007 Update note links on rename or move

- [x] VAULT-008 Read the last note while restoring the file tree

- [x] VAULT-009 Insert Markdown templates and initialize daily notes
- [x] VAULT-010 Open daily notes from a right-sidebar calendar

- [x] VAULT-011 Support relative day offsets in Templater date tags

- [x] VAULT-012 Open multiple folders in a single workspace

- [x] VAULT-013 Skip file metadata reads for non-date sorting

- [x] VAULT-014 Open local PDF files in tabs

- [x] VAULT-015 Limit concurrent disk operations during scans
