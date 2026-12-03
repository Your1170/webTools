/** SVG最適化のオプション */
export interface SvgOptimizeOptions {
  /** コメントを削除 */
  comments: boolean
  /** metadata / title / desc 要素を削除 */
  metadata: boolean
  /** タグ間の不要な空白を削除 */
  whitespace: boolean
  /** 数値表記を整理（小数第3位まで） */
  numbers: boolean
  /** 16進カラーコードを短縮 */
  colors: boolean
  /** 同色の矩形をパスに統合 */
  mergeRects: boolean
}

/** 矩形統合の結果 */
export type SvgMergeResult =
  | { merged: true; count: number; colors: number }
  | { merged: false; reason: string }

/** SVG最適化の結果 */
export interface SvgOptimizeResult {
  svg: string
  /** mergeRects が無効の場合は null */
  mergeResult: SvgMergeResult | null
}

/** 矩形データ（パス統合用） */
export interface SvgRectItem {
  x: number
  y: number
  width: number
  height: number
  fill: string
}

/** 色ごとにまとめたパス */
export interface SvgMergedPath {
  fill: string
  d: string
}
