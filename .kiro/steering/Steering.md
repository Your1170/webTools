---
inclusion: always      # 毎回（デフォルト）
---

# 作業の進め方について
- 不明な点は憶測で補わずにユーザーに質問をしてください
- 質問点がなくなってからか、`作業を開始してください`とユーザーに指示されてから作業を開始してください。
- ビルドと動作確認はある程度ユーザがおこないます。Kiroは型チェック、コードの正確性に重点を置いて作業してください
- スマホでも使用できるように作ってください。

# 質問の仕方について
質問の内容はコードブロックに囲んでください
フォーマットは以下です。
```
1. 内容
備考: 
解答欄: 

2. 内容
備考: 
解答欄: 

3. 内容
備考: 
解答欄: 
```


# 仕様書の作成について
- pagesフォルダのファイルを更新/作成を行った時に作成します。
- `.kiro/docs/reference`に`Vueファイル名.md`の形式でファイルを作成します。

# コーディングについて
## スタック
- Vue 3 (Composition API / `<script setup lang="ts">`)
- TypeScript
- Vue Router 4（Hash History）
- SCSS（`<style lang="scss" scoped>`）
- Vite 7 / vite-plugin-monaco-editor

## ファイル構成
```
src/
  pages/       # ルートに対応するページコンポーネント
  components/  # 共通UIコンポーネント
  router/      # index.ts（ルート定義）/ path.ts（リンク定義）
  style.scss   # グローバルスタイル・デザイントークン
```

## 命名規則
- コンポーネントファイル: PascalCase（例: `ImageConverter.vue`）
- ルートパス: snake_case（例: `/image_converter`）
- CSS クラス: kebab-case（例: `.page-wrapper`）
- TypeScript の変数・関数: camelCase

## スタイル
- カラー・スペーシング・トランジションは `src/style.scss` のCSS変数（`--color-*`, `--space-*`, `--transition-*`）を使う。ハードコードしない
- グローバルな共通クラス（`.btn`, `.btn-primary`, `.btn-secondary`, `.card`, `.form-input`, `.page-wrapper` など）は `style.scss` に定義済み。コンポーネント内で再定義しない
- レスポンシブのブレークポイントは `768px`（PC/Mobile の切り替え）

## 型定義
- `interface` / `type` は `<script setup>` の冒頭にまとめて定義する
- コンポーネント外に切り出す必要がある場合は `src/types/` に置く

## SVGアイコン
- インラインSVGを使う（外部ライブラリ不使用）
- `viewBox="0 0 24 24"` / `width="18" height="18"` / `fill="none" stroke="currentColor"` を基本とする
- ナビゲーション等で動的に切り替える場合は `d` 属性の文字列だけを `iconPath` として渡し、SVGの外枠はテンプレート側に書く（`src/router/path.ts` の実装を参照）
- 装飾目的のアイコンには `aria-hidden="true"` を付ける

## 新規ページの追加手順
1. `src/pages/` にコンポーネントを作成
2. `src/router/path.ts` にリンク情報（`name`, `path`, `iconPath`）を追加
3. `src/router/index.ts` にルートを追加
