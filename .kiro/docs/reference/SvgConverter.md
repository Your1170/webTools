# SvgConverter.vue — 仕様書

**ファイルパス**: `src/pages/SvgConverter.vue`

---

## 概要

SVG を入力し、ファビコン用 HTML コード、SVG ファイル、PNG / JPEG / WebP に変換する。処理はすべてブラウザ内で完結する。

## 入力

- SVG ソースコードのテキスト入力
- SVG ファイルの選択、またはドラッグ&ドロップ
- 入力は `sanitizedSvg` で `script` 要素・`on*` 属性・`javascript:` の href を除去してから使う

## SVG 最適化

`outputFormat` が `favicon` または `svg` のとき、「SVG最適化」の設定欄を表示する。  
最適化は `sanitizedSvg` に対して行い、結果は `optimizedSvg` に入る。

| 適用先 | 内容 |
|---|---|
| SVG ダウンロード | `optimizedSvg` を出力 |
| SVG コードのコピー | `optimizedSvg` をクリップボードへコピー（出力形式が SVG のとき、ダウンロードボタンの隣） |
| ファビコン用 HTML | `optimizedSvg` を URL エンコードして `<link>` に埋め込む |
| PNG / JPEG / WebP | 適用しない（`sanitizedSvg` を使う） |
| プレビュー | 適用しない（`sanitizedSvg` を使う） |

### オプション（`optimizeOptions`）

| 項目 | キー | 初期値 | 内容 |
|---|---|---|---|
| コメントを削除 | `comments` | ON | コメントノードを削除 |
| 不要なメタデータを削除 | `metadata` | ON | `metadata` / `title` / `desc` 要素を削除 |
| 不要な空白を削除 | `whitespace` | ON | タグ間の空白と XML 宣言を削除。`text` 系要素や `xml:space` がある場合はタグ間の空白削除をスキップ |
| 数値表記を整理 | `numbers` | ON | 数値属性の小数を最大 3 桁に丸める |
| カラーコードを短縮 | `colors` | ON | `#rrggbb` を `#rgb` に短縮 |
| 同色の矩形をパスに統合 | `mergeRects` | OFF | 下記の条件を満たす場合のみ |

### 矩形統合の条件

次のいずれかに当てはまる場合は統合せず、理由を画面に表示する。

- ルート直下に `rect` 以外の要素がある
- 矩形が `x` / `y` / `width` / `height` / `fill` 以外の属性を持つ
- 座標が数値として解析できない、または幅・高さが 0 以下
- `fill` に `url(` / `var(` / `currentColor` を使っている
- 異なる色の矩形が重なっている

### 容量表示

最適化前（`sanitizedSvg`）と最適化後（`optimizedSvg`）のバイト数、削減容量、削減率を表示する。容量が増えた場合は警告色で表示する。

### 失敗時

最適化に失敗した場合は、最適化せずに `sanitizedSvg` をそのまま出力する。

## 実装

- ロジック: `src/utils/svgOptimizer.ts`（`optimizeSvg`、`mergeRectsToPaths`）
- 型: `src/types/svgOptimizer.ts`
- `PixelStudio.vue` と共有する
