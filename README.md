# Graph Search Highlight

## English

Search for nodes in Obsidian's global graph and highlight the matches.

![Graph Search Highlight finds Mars nodes and centers the selected result](./images/graph-search-highlight-demo.gif)

### Features

- Search all graph nodes, including notes and tags, by a case-insensitive partial match.
- Keep matching nodes' original colors, enlarge them to twice their size, and add a glow. Dim the other nodes.
- Show matching node names in a collapsible result list.
- Click a result to move its node to the center of the graph and pulse its halo once.
- Navigate results with the arrow keys; press **Escape** on a result to return to the search field.
- Choose whether clicking a result keeps the current scale or zooms to `max(current scale, 1)`.

### Usage

1. Enable Graph Search Highlight in **Settings → Community plugins**.
2. Open the global graph view.
3. Enter a node name in the **Search nodes** field.
4. Click a result, or focus it and press **Enter**, to center its node and pulse its halo once.

To assign a shortcut to the search field, open **Settings → Hotkeys**, search for **Focus graph search**, and assign a hotkey. The command is available while the global graph is active.

You can also use the keyboard to navigate results:

- Press **Arrow Down** in the search field to focus the first result.
- Press **Arrow Up** or **Arrow Down** to move through the results. Press **Arrow Up** on the first result to return to the search field.
- Press **Escape** from a result to return to the search field without clearing the query.

### Settings

Open **Settings → Graph Search Highlight** and choose what happens when you click a search result:

- **Center**: Move the selected node to the center and keep the current scale.
- **Center and zoom in**: Move the selected node to the center and set the scale to `max(current scale, 1)`.

## 日本語

Obsidianのグローバルグラフでノードを検索し、一致したノードを強調表示します。

### 機能

- ノートやタグなど、グラフ内のすべてのノードを大文字・小文字を区別しない部分一致で検索します。
- 一致したノードは元の色を保ち、サイズを2倍にして光輪を表示します。一致しないノードは薄く表示します。
- 一致したノード名を開閉できる一覧に表示します。
- 検索結果をクリックすると、対応するノードがグラフの中央に移動し、そのノードの光輪が一度脈動します。
- 検索欄で下矢印を押すと最初の結果に移動します。結果一覧では上下矢印で移動し、先頭で上矢印を押すと検索欄に戻ります。
- 結果にフォーカスがあるときにEscapeを押すと、検索語を保ったまま検索欄に戻ります。
- クリック時の動作として、現在の倍率を維持するか、`max(現在のscale, 1)` に拡大するかを選べます。

### 使い方

1. **設定 → コミュニティプラグイン**でGraph Search Highlightを有効にします。
2. グローバルグラフを開きます。
3. **ノードを検索**欄にノード名を入力します。
4. 検索結果をクリックするか、フォーカスしてEnterを押すと、対応するノードが中央に移動し、光輪が一度脈動します。

検索欄に移動するショートカットを割り当てるには、**設定 → ホットキー**を開き、**グラフ検索欄にフォーカス**を検索してキーを割り当てます。このコマンドはグローバルグラフがアクティブなときに使えます。

キーボードでも検索結果を操作できます。

- 検索欄で下矢印を押すと、最初の検索結果にフォーカスします。
- 結果一覧では上下矢印で移動します。先頭の結果で上矢印を押すと検索欄に戻ります。
- 結果にフォーカスがあるときにEscapeを押すと、検索語を消さずに検索欄へ戻ります。

### 設定

**設定 → Graph Search Highlight**を開き、検索結果をクリックしたときの動作を選びます。

- **中央へ移動**：現在の倍率を保ち、選択したノードを中央に移動します。
- **中央へ移動して拡大**：選択したノードを中央に移動し、倍率を`max(現在のscale, 1)`にします。
