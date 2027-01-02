# Memo 開発ガイド

Memo はローカルフォルダを開く React / TypeScript アプリ。編集には
CodeMirror、状態管理には Zustand、ビルドには Vite を使う。ノートと添付ファイルは
ブラウザの File System Access API で直接読み書きする。

## 起動と検証

```sh
npm ci
npm run dev
npm run lint
npm test
npm run build
npx playwright-core install chromium
npm run test:layout
```

ブラウザテストには事前に `npm run build` が必要。既存の Chromium を使う場合は
`MEMO_CHROMIUM=/path/to/chromium npm run test:layout` で実行できる。テストは
Chromium の OPFS に作った一時 Vault で動く。検索・並べ替え・コードブロック・
Vault 走査の単体テストは Chromium を起動せず確認できる。

ローカルで Vault を開くには `localhost`、配信する場合は HTTPS を使う。
`npm run preview` でプロダクションビルドを確認できる。配信成果物は `dist/` に出る。

## コードの案内

| 変更したいもの | 開くファイル |
| --- | --- |
| アプリ起動、パネル、ショートカット | `App.tsx`、`layout.ts`、`preferences.ts` |
| Vault の開閉、タブ遷移、保存、競合処理 | `store.ts` |
| ブラウザのフォルダ権限、ファイル操作、追加 Vault | `vault.ts` |
| フォルダ走査、更新日時、ツリーと名前索引 | `vaultScan.ts`、`vaultTree.ts` |
| Workspace 設定と保存形式 | `workspacePreferences.ts`、`vaultSettings.ts` |
| ファイル一覧、ドラッグ、並べ替え、検索 | `Sidebar.tsx`、`drag.ts`、`sort.ts`、`search.ts` |
| タブ、スタック、ペイン分割 | `tabLayout.ts`、`Tabs.tsx`、`EditorPanes.tsx` |
| 本文の編集、見出し抽出、Vim | `Editor.tsx`、`noteText.ts`、`vimMode.ts`、`vimMappings.ts` |
| Markdown と数式のプレビュー | `livePreview.ts`、`mathSyntax.ts`、`mathPreview.ts`、`noteEmbed.ts` |
| Wikilink、画像、PDF リンクの解決 | `vaultLinks.ts`、`wikilinkCompletion.ts` |
| ファイル移動時のリンク書き換え | `renameLinks.ts` |
| 日付、Daily Note、テンプレート | `Calendar.tsx`、`templates.ts`、`TemplatePicker.tsx` |
| PDF タブ、ファイル操作メニュー、テーマ | `PdfViewer.tsx`、`NoteActions.tsx`、`vaultTheme.ts`、`index.css` |

大きな処理はライフサイクルと一緒に追うと分かりやすい。Vault を開くと
`store.ts` が設定と保存済みフォルダハンドルを取得し、ファイルツリーとタブを復元する。
ノートを開くと `Editor.tsx` を必要時に読み込む。編集内容はリアクティブなストアの
外に保持し、保存やノート切り替えのタイミングで利用する。

## データと整合性

- Markdown と添付ファイルは元の Vault ディレクトリに残る。メイン Vault の
  `.memo/settings.json` に表示設定とタブレイアウトが保存される。ブラウザの IndexedDB
  はフォルダハンドルの復元に使う。
- Workspace 内部では追加 Vault のパスに識別子を付ける。UI から取得するパスと、
  実際に Vault 内で読むパスを混同しない。新規ノート・添付・Daily Note の保存先は
  [Vault 仕様](specs/vault.md)に従う。
- 保存は読み込み時点のファイル内容を確認してから確定する。外部変更と競合した
  ドラフトは解決まで保持する。同期や保存の修正ではタブ切り替え、ファイル削除、
  Vault 切り替えの経路も確認する。
- 検索キャッシュは Vault ごとに分かれる。走査結果の適用時や本文の保存時に
  無効化する。日時取得を省くモードでも、古い本文を次の走査まで持ち越さない。
- 画像の Blob URL は同じ Vault の表示で再利用し、Vault を離れたときに解放する。
  PDF の Blob URL はビューの表示期間に対応する。

## パフォーマンスを検証する

測定対象を分ける。Vault の走査、ファイル本文を開く処理、CodeMirror の描画、
検索の本文読み取りにはそれぞれ異なるコストがある。

今回の走査計測は Chromium の OPFS 上に 120 フォルダ・2,400 ノートを作り、
同じデータを変更前と変更後の `walkVault` で各 9 回走査した。表は中央値。
変更前後でツリーと Markdown 名の索引が一致することも比較した。

| 走査モード | 変更前 | 変更後 |
| --- | ---: | ---: |
| 更新日時の取得なし | 204 ms | 82 ms |
| 更新日時の取得あり | 667 ms | 532 ms |

`vaultScan.test.mjs` は日時なしの走査でメタデータを取得しないこと、同時 I/O が
16 件以内に収まること、重複名の解決順が並行処理で変わらないことを確認する。
`search.test.mjs` では表示件数が埋まったときの停止と同時クエリの読み取り共有を確認する。

新機能や仕様変更の参照先は [Vault](specs/vault.md)、
[エディタ](specs/editor.md)、[サイドバー](specs/sidebar.md)、
[クリッパー](specs/clipper.md)。
