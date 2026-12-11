# Memo

日本語 · [English](README.en.md)

Memo は、研究ノート向けのローカル Markdown エディターです。デスクトップ版の Chrome または Edge でフォルダーを開くと、中にある拡張子が .md のファイルを直接編集できます。既存の Obsidian vault もそのまま開けます。アプリはブラウザ上で動作します。

## 起動

    npm ci
    npm run dev

Vite が表示する localhost のアドレスを開き、**Open folder** を選びます。公開用にビルドする場合は npm run build を実行し、生成された dist/ を HTTPS または localhost で配信します。

## 数式と AI エージェント

- インライン数式は `$…$` または `\(…\)`、別行立ての数式は `$$…$$` または `\[…\]` で書けます。数式にカーソルを置くと LaTeX ソースを編集できます。KaTeX は必要に応じて読み込まれ、`\Tr` と `\Var` はどのノートでも使えます。
- 同じフォルダーを AI エージェントで開けます。**Copy AI context** で相対パス、行番号の範囲、見出し、選択した Markdown ソースをまとめてコピーできます。
- ウィンドウにフォーカスが戻ると、ディスク上で変更されたノートを読み直します。未保存の編集が競合した場合は自動保存を止めます。**Review external change** から両方の版を比較し、マージして保存するか、ディスク上の版を読み直せます。外部から削除された場合は、下書きを破棄する前にレビュー画面からコピーできます。
- ブラウザは書き込みの直前にディスク上の版を確認します。外部プロセスがその直後に同じファイルへ書き込むと、競合する可能性があります。

## 編集とノートの移動

- **⋯ → Pin tab** で現在のタブを固定すると、再起動後も復元されます。通常のタブを復元するかは Settings の **Restore unpinned tabs** で切り替えられます。

- タイトル右側の **⋯** から、ピン留め、名前変更、フォルダー移動、パスやウィキリンクのコピー、タブを閉じる操作ができます。

- `[[` を入力するとカーソルの位置に候補が出ます。上下キーと Enter、またはクリックで選べます。Esc で候補を閉じます。
- 本文の上にファイル名から .md を除いたタイトルを表示します。タイトルを編集して Enter を押すか、入力欄から離れるとファイル名が変わります。Esc でキャンセルできます。
- サイドバーから複数のノートを開いてタブで切り替えられます。閉じたタブのファイルはディスクに残ります。保存が競合した下書きは、別のタブで作業している間も保持されます。
- Ctrl+K または Cmd+K でファイル名と本文を検索できます。アウトラインから見出しに移動できます。サイドバーの表示切り替えにもショートカットを割り当てられます。
- ウィキリンクからノートを開いたり作成したりできます。相対パスで指定した画像、画像の埋め込み、表、タスクリストはエディター内に表示されます。
- ファイルツリーでは名前の変更、ドラッグでの移動、並べ替え、ピン留めができます。Untitled のノートに最初の H1 見出しを書き終えると、その見出しがファイル名になります。
- フェンス付きコードブロックの末尾にある空行で Enter を押すと、コードブロックから抜けられます。テーマとタブ幅は設定で変更できます。

## vault の設定

設定は vault 内の `.memo/settings.json` に保存します。設定ファイルがない vault を初めて開くと、従来のブラウザ設定を引き継ぎます。設定ファイルがすでにあれば、その内容が優先されます。

- **New note folder** と **Image attachment folder** で保存先を指定できます。フォルダー自体の新規ノートボタンを使うと、そのフォルダーに作成します。
- 画像をノートにドロップすると、添付先にコピーして `![[path/to/image.png]]` を挿入します。`![[image.png|300]]` で表示幅を指定できます。添付先は vault ルート、指定フォルダー、ノートと同じフォルダー、ノートの下のサブフォルダーから選べます。
- `![[Note#Heading]]` で別ノートの見出し以下を Markdown 表示できます。埋め込みをクリックすると元ノートに移動します。埋め込み内のリンクも使えます。
- **Pinned**、**Recent**、**Notes** は見出しをクリックして折り畳めます。
- Settings でショートカットを登録し、**Save preferences** で保存します。新規ノートの初期設定は Windows/Linux で Ctrl+Alt+N、macOS で Cmd+Option+N です。

## 検索とコピー

空白で並べた検索条件はすべて満たす必要があります。フレーズは二重引用符で囲み、除外する語には `-` を付けます。`OR` で条件のグループを分けられます。`file:`、`path:`、`content:` で対象をファイル名、パス、本文に絞れます。

    path:research content:"free probability" -draft OR file:seminar

フェンス付きコードブロックの **Copy** ボタンで、中のコードをコピーできます。

## Vim モード

Settings で **Vim mode** を有効にします。Insert モードで `jk` を押すと Normal モードに戻ります。`yy` や Visual モードの `y` は OS のクリップボードにもコピーします。OS のクリップボードから貼り付けるには `"+p`、Vim 内のレジスタから貼り付けるには `p` を使います。`:w` で、競合を確認してから保存できます。

**Vim key mappings** には１行に１つずつ設定を書けます。Normal、Insert、Visual モードにそれぞれ `nnoremap`、`inoremap`、`vnoremap` を使えます。再帰マッピングの `nmap`、`imap`、`vmap` にも対応しています。

    inoremap jk <Esc>
    nnoremap H ^
    nnoremap L $

キーマップは vault に保存されます。Vim モードには CodeMirror の Vim 実装を使用しています。

言語名付きのコードブロックは構文ハイライトされます。Settings の **Code syntax highlighting** で切り替えられます。数式はクリックして編集でき、描画に失敗した場合は LaTeX のエラーが表示されます。

## 開発

    npm run lint
    npm test
    npm run build
    npx playwright-core install chromium
    npm run test:layout

手元の Chromium でブラウザテストを実行する場合は、環境変数 MEMO_CHROMIUM に実行ファイルのパスを指定します。

Memo は Vlad Arbatov の [mdd](https://github.com/vladzima/mdd) をベースにしています。元の MIT ライセンスは [LICENSE](LICENSE) にあります。mdd は [writer-computer](https://github.com/joelbqz/writer-computer) に着想を得ています。
