# Editor

Live-preview markdown editing: syntax marks hide until the cursor touches them,
so you edit rendered text rather than a split pane. Tables, images, and task
lists render in place; `![](path)` and `![[embed]]` resolve against the vault.

Enter on a blank line at the tail of a fenced code block exits the block: a
closed fence drops the blank line and lands after the closing mark, an unclosed
fence turns the blank line into the closing mark. Without this an unclosed
fence runs to the end of the note and there is no way out of it. Fences nested
in quotes or lists are left to plain Enter.

Wikilinks `[[Note]]` and `[[Note|alias]]` navigate on click and create the note
if it doesn't exist. A new note names itself from its first `# heading` once the
cursor leaves that line — it never overwrites a chosen name or an existing file.

Autosave fires on idle and on ⌘S. Edits made outside the app (Obsidian,
Syncthing, git) are picked up when the window regains focus. An outline panel
updates as headings change, tracks scroll position, and jumps on click. On desktop, the outline header hides the panel, and the note title bar opens it again. The vault remembers its visibility. Settings can assign an outline shortcut. Dark mode, word count, adjustable tab size, Vesper theme.

Vaults can opt into a custom theme from `.memo/theme.css` in Settings. The stylesheet is read asynchronously on vault open and refreshed when the window regains focus. Turning it off or switching vaults removes the styles.

KaTeX renders inline math with dollar or parenthesis delimiters and display math
with double-dollar or bracket delimiters. Code stays literal, the cursor reveals
math source, and the renderer loads when a formula or rendered Markdown preview needs it. The welcome screen loads without the editor or preview renderer. Copy AI context
includes a vault-relative path, line range, enclosing heading, and selection.

Vim mode can be enabled in Settings. It adds a mode and Ex command panel,
uses the usual guarded save for :w, and starts with jk mapped to Escape in
Insert mode. Settings accepts mode-specific key mappings and saves them in
the vault settings file. Plain yank, delete, and change commands also write to the system clipboard.
Plain `p` and `P` read the system clipboard. Explicit Vim registers such as
`"ap` and `""p` still use their stored values. A trailing newline makes
clipboard text linewise. If clipboard permission is denied, Memo shows how
to permit access or use the browser’s Paste command in Insert mode.
Insert mappings have a 750 ms chord window. IME composition boundaries
clear pending Insert-mode chords.

Notes open in tabs. Pinned tabs always restore when the vault reopens. The
**Restore unpinned tabs** setting controls restoration of the remaining tabs. Opening the same path selects its existing tab.
The editor saves on a switch and holds unsaved drafts if a write is blocked.
Closing a tab with an unresolved draft keeps it open for review.

Drag desktop tabs along a tab bar to reorder or into another group's tab bar
to move them. A drop along any edge of an editor creates a group on that side.
The active group edits; other groups show rendered Markdown and switch to
editing when their tab or preview is clicked. Empty groups collapse. The vault
restores group layout and tab order for whichever tabs are eligible to reopen.
Narrow screens show all open tabs in a single bar.

Drop local image files onto the editor to save them and insert Obsidian image embeds. Image embeds support paths and width hints. Note embeds render Markdown for the note or named heading.

Fenced code blocks have a Copy button. Click a rendered note embed to open its source. Wikilinks and relative Markdown note links inside the embed open vault notes.

The title field above the editor displays the filename without .md. Editing
the field renames the file. Press Enter or leave the field to apply, or press
Escape to cancel. The title field is separate from Markdown contents.

Typing [[ shows note suggestions under the cursor. Filter by filename or
path, and select with the arrow keys and Enter or click a result. Nested
notes use vault-relative targets to disambiguate duplicate names.

The Vim Insert caret uses the active theme color. Click rendered formulas
to expose their Markdown source. A failed LaTeX preview shows the error and
the formula source. Fenced code syntax highlighting is a vault preference.

HTTP and HTTPS links are clickable in preview. Inline dollar math accepts
padding around TeX commands such as \mathbb Q.

Table previews render LaTeX formulas in header and body cells.

Right-click a tab to open the same menu for that note. The note title menu offers pinning, renaming, moving, path and wikilink copying, and closing the current tab.

Drop a tab on the center of another tab to stack them. The active stack shows
its member tabs on a second row. A rounded outline marks stacks in the main row. Drop at the edge of a tab to reorder as usual.
The tab context menu can stack a tab with the active tab or remove it from its
stack. Stacks are saved with the workspace layout and collapse to a regular tab
when one member remains.

# Tasks

- [x] EDIT-005 Exit a fenced code block with Enter on a blank tail line
  Enter inside a fence only adds code rows, and an unclosed fence runs to
  the end of the note, so an all-code note traps the cursor. On a blank
  line at the block's tail, Enter exits: a closed fence drops the blank
  line and lands after the closing fence; an unclosed fence turns the
  blank line into the closing fence.

- [x] EDIT-006 Render LaTeX math in Markdown source
- [x] EDIT-007 Copy the current note location and selection for an agent

- [x] EDIT-008 Add Vim mode and configurable mappings

- [x] EDIT-009 Open several notes in tabs

- [x] EDIT-010 Drop images and render Obsidian embeds

- [x] EDIT-011 Render Markdown in note embeds

- [x] EDIT-012 Copy fenced code and navigate note embeds

- [x] EDIT-013 Copy unqualified Vim yanks to the system clipboard

- [x] EDIT-014 Show an editable filename above each note

- [x] EDIT-015 Complete wikilinks from vault notes

- [x] EDIT-016 Improve Vim caret, math editing, and code highlighting

- [x] EDIT-017 Keep the outline up to date when saving manually

- [x] EDIT-018 Open web links and render ungrouped LaTeX arguments

- [x] EDIT-019 Render math in Markdown table cells

- [x] EDIT-020 Add a note actions menu

- [x] EDIT-021 Restore pinned and optionally other tabs

- [x] EDIT-022 Open note actions from a tab context menu

- [x] EDIT-023 Load an optional vault stylesheet

- [x] EDIT-024 Reorder and split editor tabs by dragging
- [x] EDIT-025 Toggle the outline

- [x] EDIT-026 Handle system clipboard paste with Vim

- [x] EDIT-027 Defer editor and preview code until needed

- [x] EDIT-028 Group tabs into two-level stacks
