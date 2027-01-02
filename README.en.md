# Memo

[日本語](README.md) · English

Memo is a local Markdown editor for research notes. Open a folder in desktop
Chrome or Edge and edit its .md files in place. An existing Obsidian vault works
as a folder of notes. Memo's frontend is static and runs in the browser.

## Run

    npm ci
    npm run dev

Open the localhost address that Vite prints and choose **Open folder**. To serve
a production build, run npm run build and serve dist/ over HTTPS or localhost.

## Math and agent workflows

- Open PDFs from the vault file tree to view them in a tab.
- Drop a tab onto another tab’s center to stack them. The active stack opens a second tab row. Right-click a tab to remove it from its stack.
- Use **Add vault folder** to open several vaults together. New notes default to the primary vault. Use **New note here** on a folder to choose another destination. Daily Notes default to the active note’s vault, or the primary vault when no note is open. The calendar can target any open vault.
- Inline math accepts $…$ and \(…\). Display math accepts $$…$$ and \[…\].
  Move the cursor into the formula to edit its source. KaTeX loads on demand.
  The \Tr and \Var macros are available in all notes.
- Open the same folder in your agent. **Copy AI context** copies the note's
  relative path, line range, enclosing heading, and selected source.
- Memo reloads clean notes changed on disk when the window regains focus.
  If disk contents change while a draft is unsaved, autosave pauses. Use
  **Review external change** to compare both versions and save a merge or
  reload the disk version. For an externally deleted note, copy the draft
  from the review before discarding it.
- The browser checks the disk version before publishing a staged write. An
  external process can still race the moment the browser commits the write.

## Editor and navigation

- Pin the current tab using **⋯ → Pin tab**. Pinned tabs are always restored. Settings → **Restore unpinned tabs** controls whether other tabs are reopened.

- Use **⋯** beside the note title to pin, rename, or move the note, copy its path or wikilink, or close the tab.

- Type [[ to search for a note at the cursor. Use the arrow keys and Enter
  or click a suggestion. Escape closes the list.
- The title above a note shows its filename without .md. Edit the title to
  rename the file, then press Enter or leave the field. Escape cancels.

- Open several notes from the sidebar and switch between them in the tab bar.
  Closing a tab leaves the file on disk. Drafts with save conflicts stay in
  their tabs while you work in another note.

- By default, Ctrl+K or Cmd+K searches filenames and note text. The outline
  jumps to headings. The sidebar toggle also has a configurable shortcut.
- Wikilinks can open or create notes. Relative image links, image embeds,
  tables, and task lists render inline.
- The file tree supports renaming, dragging, sorting, and pinning notes.
  An Untitled note takes its name from its first H1 once the heading is written.
- Press Enter on a blank line at the end of a fenced code block to leave it.
  Settings include themes and tab width.
- To customize the theme, create `.memo/theme.css` in the vault and turn on **Load .memo/theme.css** in Settings. Refocus the app to pick up changes.
- Right-click sidebar files and folders to rename, move, or copy their paths. Folder menus also let you create notes and subfolders directly inside.
- Renaming or moving notes and folders in Memo updates wikilinks, note embeds, and Markdown links to the affected notes. Memo reports links it could not update because of unsaved edits or disk conflicts.
- Drag tabs to reorder them, move them between tab bars, or drop them at an editor edge to split left, right, above, or below. Click another group to switch editing to it.
- The calendar button opens today’s Daily Note at `Daily/YYYY-MM-DD.md` by default. Set the folder or assign a shortcut in Settings.
- Open the right-hand calendar to browse months and open daily notes by date. A dot marks an existing note.
- Choose **⋯ → Insert template** in the note title bar to insert Markdown from `Templates/`. Set **Daily note template** to initialize new daily notes. Templates support `{{title}}`, `{{date}}`, `{{time}}`, and basic Obsidian Templater tags. Use `<% tp.date.now("YYYY-MM-DD", -1) %>` for the previous day and wrap it in a wikilink to navigate between daily notes.
- Hide the outline from its own header and reopen it from the note title bar. The vault remembers its visibility, tab order, and splits.

## Workspace preferences

Memo saves preferences in .memo/settings.json inside the vault. The first
time a vault has no settings file, Memo imports existing browser preferences.
An existing vault settings file takes precedence.

- Set **New note folder** and **Image attachment folder** in Settings using
  paths relative to the vault. A folder's own New note button uses that folder.
- Drop local images into a note to save copies in the attachment folder and
  insert ![[path/to/image.png]] links. Use ![[image.png|300]] for a width hint.
  Use ![[Note#Heading]] to display the section as rendered Markdown. Click
  an embed to open its source note. Internal links inside an embed work too.
  The attachment location can also follow the note's folder or a subfolder
  inside that folder.
- Click **Pinned**, **Recent**, or **Notes** to collapse that section.
- Record shortcuts in Settings. The default for a new note is Ctrl+Alt+N on
  Windows/Linux and Cmd+Option+N on Mac. Use **Save preferences** to apply them.

## Search and copy

Spaces combine search terms. Use double quotes around a phrase, a minus sign
to exclude a term, and OR to match either group. The file:, path:, and content:
operators restrict which field is searched.

    path:research content:"free probability" -draft OR file:seminar

Use **Copy** on a fenced code block to copy its contents without the fence.

## Vim mode

Enable **Vim mode** in Settings. In Insert mode, press **jk** to return to
Normal mode. Plain yanks (such as **yy** or Visual **y**) also copy to the system
clipboard. Use `p` or `P` to paste from the system clipboard. Use `""p` for Vim’s unnamed register. If the browser blocks clipboard access, allow it for Memo
or use the browser’s Paste command in Insert mode. Use **:w** to save through Memo's normal conflict checks.

**Vim key mappings** takes one mapping per line. Use nnoremap, inoremap or
vnoremap for Normal, Insert or Visual mode. Recursive nmap, imap and vmap
are also available. For example:

    inoremap jk <Esc>
    nnoremap H ^
    nnoremap L $

Save the mappings to keep them in the vault. This setting uses the
CodeMirror Vim implementation.

Fenced code with a language label is highlighted by default. Toggle **Code syntax highlighting** in Settings. Click a rendered equation to edit it and review any LaTeX error.

## Development

See the [developer guide](docs/DEVELOPMENT.md) for architecture, storage invariants, and scan benchmarks.

    npm run lint
    npm test
    npm run build
    npx playwright-core install chromium
    npm run test:layout

Set MEMO_CHROMIUM to use an existing Chromium executable for the browser test.

Memo is based on [mdd](https://github.com/vladzima/mdd) by Vlad Arbatov.
The original MIT license is retained in LICENSE.

The original editor was inspired by [writer-computer](https://github.com/joelbqz/writer-computer).
