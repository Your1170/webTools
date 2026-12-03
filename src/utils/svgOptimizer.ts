import type {
  SvgOptimizeOptions,
  SvgOptimizeResult,
  SvgMergeResult,
  SvgRectItem,
  SvgMergedPath,
} from '../types/svgOptimizer'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** 数値表記を整理する対象の属性 */
const NUMERIC_ATTRIBUTES = new Set([
  'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'cx', 'cy', 'r', 'rx', 'ry',
  'width', 'height',
  'stroke-width', 'stroke-dashoffset', 'stroke-miterlimit',
  'opacity', 'fill-opacity', 'stroke-opacity',
  'font-size', 'letter-spacing', 'word-spacing',
  'offset', 'stop-opacity',
])

/** カラーコードを短縮する対象の属性 */
const COLOR_ATTRIBUTES = new Set([
  'fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color',
])

/** 矩形統合の対象にできる属性（これ以外を持つ矩形があれば統合しない） */
const MERGEABLE_RECT_ATTRIBUTES = new Set(['x', 'y', 'width', 'height', 'fill'])

/** 空白の削除でテキスト内容が変わり得る要素 */
const WHITESPACE_SENSITIVE = /<(text|tspan|textPath|pre)[\s>]|xml:space/i

/** 小数を最大3桁に丸める */
function shortenNumbers(value: string): string {
  return value.replace(/-?\d+\.\d+(?:[eE][+-]?\d+)?/g, match => {
    const n = Number(match)
    if (!Number.isFinite(n)) return match
    return String(Number(n.toFixed(3)))
  })
}

/** #rrggbb を #rgb に短縮する */
function shortenColor(value: string): string {
  return value.replace(/#([0-9a-f])\1([0-9a-f])\2([0-9a-f])\3\b/gi, '#$1$2$3')
}

/** 文字列を SVG ドキュメントとして解析する。不正な場合は Error を投げる */
function parseSvg(svg: string): Document {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  if (doc.querySelector('parsererror')) {
    throw new Error('SVGとして解析できません。コードを確認してください。')
  }
  if (doc.documentElement.localName.toLowerCase() !== 'svg') {
    throw new Error('ルート要素が<svg>ではありません。')
  }
  return doc
}

/** 基本最適化（コメント / メタデータ / 数値 / カラー） */
function basicOptimize(doc: Document, options: SvgOptimizeOptions): void {
  if (options.comments) {
    const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_COMMENT)
    const comments: Node[] = []
    while (walker.nextNode()) comments.push(walker.currentNode)
    comments.forEach(node => node.parentNode?.removeChild(node))
  }

  if (options.metadata) {
    doc.querySelectorAll('metadata, title, desc').forEach(node => node.remove())
  }

  if (!options.numbers && !options.colors) return

  const elements: Element[] = [doc.documentElement, ...Array.from(doc.documentElement.querySelectorAll('*'))]
  for (const element of elements) {
    for (const attr of Array.from(element.attributes)) {
      let value = attr.value
      if (options.numbers && NUMERIC_ATTRIBUTES.has(attr.localName)) value = shortenNumbers(value)
      if (options.colors && COLOR_ATTRIBUTES.has(attr.localName)) value = shortenColor(value)
      if (value !== attr.value) attr.value = value
    }
  }
}

function rectanglesOverlap(a: SvgRectItem, b: SvgRectItem): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

/**
 * 矩形を色ごとにまとめ、1色1パスのデータにする。
 * 呼び出し側で「異なる色の矩形が重ならない」ことを保証すること。
 */
export function mergeRectsToPaths(rects: SvgRectItem[]): SvgMergedPath[] {
  const groups = new Map<string, string>()
  for (const r of rects) {
    const segment = `M${r.x} ${r.y}h${r.width}v${r.height}h-${r.width}Z`
    groups.set(r.fill, (groups.get(r.fill) ?? '') + segment)
  }
  return Array.from(groups, ([fill, d]) => ({ fill, d }))
}

/** ルート直下が rect のみの SVG で、同色の矩形をパスに統合する（条件外はスキップ） */
function mergeRectangles(doc: Document): SvgMergeResult {
  const root = doc.documentElement
  const children = Array.from(root.children)

  if (children.length === 0) return { merged: false, reason: '矩形が見つかりませんでした。' }
  if (!children.every(el => el.localName === 'rect')) {
    return { merged: false, reason: 'rect以外の要素があるためスキップしました。' }
  }

  const rects: SvgRectItem[] = []
  for (const el of children) {
    const hasOtherAttribute = Array.from(el.attributes).some(a => !MERGEABLE_RECT_ATTRIBUTES.has(a.name))
    if (hasOtherAttribute) {
      return { merged: false, reason: '複雑な属性を持つ矩形があるためスキップしました。' }
    }

    const x = Number(el.getAttribute('x') || 0)
    const y = Number(el.getAttribute('y') || 0)
    const width = Number(el.getAttribute('width'))
    const height = Number(el.getAttribute('height'))
    if (
      !Number.isFinite(x) || !Number.isFinite(y) ||
      !Number.isFinite(width) || !Number.isFinite(height) ||
      width <= 0 || height <= 0
    ) {
      return { merged: false, reason: '矩形の座標を安全に解析できないためスキップしました。' }
    }

    const fill = el.getAttribute('fill') || 'black'
    if (/url\(|var\(|currentColor/i.test(fill)) {
      return { merged: false, reason: '複雑な塗り設定があるためスキップしました。' }
    }
    rects.push({ x, y, width, height, fill })
  }

  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i]!
      const b = rects[j]!
      if (a.fill !== b.fill && rectanglesOverlap(a, b)) {
        return { merged: false, reason: '異なる色の矩形が重なっているためスキップしました。' }
      }
    }
  }

  const paths = mergeRectsToPaths(rects)
  const fragment = doc.createDocumentFragment()
  for (const p of paths) {
    const path = doc.createElementNS(SVG_NS, 'path')
    path.setAttribute('fill', p.fill)
    path.setAttribute('d', p.d)
    fragment.appendChild(path)
  }
  root.replaceChildren(fragment)

  return { merged: true, count: rects.length, colors: paths.length }
}

/** SVG文字列を最適化する。解析できない場合は Error を投げる */
export function optimizeSvg(svg: string, options: SvgOptimizeOptions): SvgOptimizeResult {
  const doc = parseSvg(svg)
  basicOptimize(doc, options)
  const mergeResult = options.mergeRects ? mergeRectangles(doc) : null

  let result = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^?]*\?>\s*/i, '')
  if (options.whitespace && !WHITESPACE_SENSITIVE.test(result)) {
    result = result.replace(/>\s+</g, '><')
  }
  if (options.whitespace) result = result.trim()

  return { svg: result, mergeResult }
}
