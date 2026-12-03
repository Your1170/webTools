<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { optimizeSvg, mergeRectsToPaths } from '../utils/svgOptimizer'
import type { SvgOptimizeOptions, SvgRectItem } from '../types/svgOptimizer'

// ============================================================
// Undo / Redo 履歴
// ============================================================

const HISTORY_MAX = 50

// スナップショットはピクセルデータの shallow copy（JSON化してDeepCopy）
const undoStack = ref<string[]>([])
const redoStack = ref<string[]>([])

const canUndo = computed(() => undoStack.value.length > 0)
const canRedo = computed(() => redoStack.value.length > 0)

/** ピクセルと選択範囲をまとめてスナップショット化 */
function snapshotState(): string {
  return JSON.stringify({
    p: pixels.value,
    s: Array.from(selectionSet.value),
    w: canvasWidth.value,
    h: canvasHeight.value,
  })
}

/** スナップショットからピクセル・選択範囲・キャンバスサイズを復元 */
function restoreState(json: string) {
  const data = JSON.parse(json) as { p: PixelData; s: string[]; w?: number; h?: number }
  const sizeChanged = !!data.w && !!data.h && (data.w !== canvasWidth.value || data.h !== canvasHeight.value)
  if (data.w && data.h) {
    canvasWidth.value  = data.w
    canvasHeight.value = data.h
  }
  pixels.value = data.p
  selectionSet.value = new Set(data.s)
  if (sizeChanged) resetView()
  // 選択が空になった場合もマーチングアンツの描画を消すため必ず再描画する
  nextTick(() => {
    renderMain()
    renderSelection()
  })
}

/** 操作前に呼ぶ。現在状態を undo スタックに積み、redo をクリア */
function pushHistory() {
  undoStack.value.push(snapshotState())
  if (undoStack.value.length > HISTORY_MAX) undoStack.value.shift()
  redoStack.value = []
}

function undo() {
  if (!canUndo.value) return
  redoStack.value.push(snapshotState())
  restoreState(undoStack.value.pop()!)
}

function redo() {
  if (!canRedo.value) return
  undoStack.value.push(snapshotState())
  restoreState(redoStack.value.pop()!)
}

// ============================================================
// 型定義
// ============================================================

type ToolType = 'pen' | 'eraser' | 'fill' | 'eyedropper' | 'select' | 'move'
type ExportFormat = 'png' | 'jpeg' | 'webp' | 'svg' | 'json'
type ImportMode = 'convert' | 'underlay'
type FitMode = 'contain' | 'stretch' | 'crop'
type SelectMode = 'add' | 'subtract'

interface CanvasPreset {
  label: string
  width: number
  height: number
}

interface PixelData {
  // key: "x,y", value: color string (e.g. "#ff0000") or "" for transparent
  [key: string]: string
}

interface UnderlayLayer {
  image: HTMLImageElement | null
  opacity: number
  visible: boolean
  x: number
  y: number
  width: number
  height: number
}

interface ImportSettings {
  mode: ImportMode
  fitMode: FitMode
  targetWidth: number
  targetHeight: number
  keepAspect: boolean
  preserveTransparency: boolean
}

interface ExportSettings {
  format: ExportFormat
  scale: number
  quality: number
  bgColor: string
  transparent: boolean
  includeSvgOptimize: boolean
  mergeSvgPaths: boolean
  includeUnderlay: boolean
}

// 作業ファイル（JSON）
interface ProjectUnderlay {
  src: string        // 画像の Data URL
  opacity: number
  visible: boolean
  x: number
  y: number
  width: number
  height: number
}

interface ProjectFile {
  format: string
  version: number
  name: string
  width: number
  height: number
  palette: string[]  // 使用色の一覧
  data: number[]     // [パレット番号 or -1(透明), 連続数, ...] を左上から右下へ並べたもの
  bgColor: string
  showBgCheck: boolean
  underlay: ProjectUnderlay | null
}

interface LoadedProject {
  name: string
  width: number
  height: number
  pixels: PixelData
  bgColor: string
  showBgCheck: boolean
  underlay: ProjectUnderlay | null
  usedDots: number
  colorCount: number
}

type ParseProjectResult =
  | { ok: true; project: LoadedProject }
  | { ok: false; error: string }

type SvgTextResult =
  | { ok: true; svg: string }
  | { ok: false; error: string }

// 自動保存（IndexedDB）
interface AutosaveRecord {
  json: string      // 作業ファイル（JSON）と同じ形式の文字列
  savedAt: number   // 保存した時刻（ミリ秒）
  width: number
  height: number
}

type AutosaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error' | 'unavailable'

// 選択範囲の移動
interface MoveItem {
  x: number
  y: number
  color: string | undefined  // 透明のマスは undefined
}

interface MoveBase {
  items: MoveItem[]   // 移動開始時の、選択範囲の各マス
  pixels: PixelData   // 移動開始時の絵（途中で元に戻すために持つ）
  minX: number
  maxX: number
  minY: number
  maxY: number
  dx: number          // 今の移動量（開始位置からの差）
  dy: number
  pushed: boolean     // 履歴に積んだか（最初に動いたときに 1 回だけ積む）
}

interface FileSizeInfo {
  png: string
  jpeg: string
  webp: string
  svg: string
  svgCode: string
  faviconLink: string
  json: string
}

// ============================================================
// 定数
// ============================================================

const CANVAS_PRESETS: CanvasPreset[] = [
  { label: '8 × 8',       width: 8,    height: 8    },
  { label: '16 × 16',     width: 16,   height: 16   },
  { label: '24 × 24',     width: 24,   height: 24   },
  { label: '32 × 32',     width: 32,   height: 32   },
  { label: '48 × 48',     width: 48,   height: 48   },
  { label: '64 × 64',     width: 64,   height: 64   },
  { label: '96 × 96',     width: 96,   height: 96   },
  { label: '128 × 128',   width: 128,  height: 128  },
  { label: '256 × 256',   width: 256,  height: 256  },
  { label: '512 × 512',   width: 512,  height: 512  },
  { label: '1024 × 1024', width: 1024, height: 1024 },
  { label: '自由入力',    width: -1,   height: -1   },
]

const EXPORT_FORMAT_LABEL: Record<ExportFormat, string> = {
  png:  'PNG',
  jpeg: 'JPEG',
  webp: 'WebP',
  svg:  'SVG',
  json: 'JSON（作業ファイル）',
}

const TOOL_LABELS: Record<ToolType, string> = {
  pen:        'ペン',
  eraser:     '消しゴム',
  fill:       '塗りつぶし',
  eyedropper: 'スポイト',
  select:     '自動選択',
  move:       '選択範囲を移動',
}

const TOOL_ICONS: Record<ToolType, string> = {
  pen:        'M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 1 1 3.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z',
  eraser:     'M20 20H7L3 16l10-10 7 7-3.5 3.5M6.5 17.5l5-5',
  fill:       'M19 11H5m14 0a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2m14 0V9a2 2 0 0 0-2-2M5 11V9a2 2 0 0 1 2-2m0 0V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v2M7 7h10',
  eyedropper: 'M2 22l4-4m0 0L18.5 5.5a2.121 2.121 0 0 0-3-3L3 15l3 3zm13-13l3 3',
  select:     'M4 3h4v4H4zM10 3h4v4h-4zM16 3h4v4h-4zM4 9h4v4H4zM16 9h4v4h-4zM4 15h4v4H4zM10 15h4v4h-4zM16 15h4v4h-4z',
  move:       'M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20',
}

const MIN_ZOOM = 1
const MAX_ZOOM = 64
const DEFAULT_ZOOM_SMALL = 16  // ≤32px キャンバス
const DEFAULT_ZOOM_MEDIUM = 8  // ≤128px キャンバス
const DEFAULT_ZOOM_LARGE = 4   // それ以外

const MAX_CANVAS_SIZE = 4096
const PROJECT_FORMAT = 'pixel-studio'
const PROJECT_VERSION = 1
const PROJECT_MAX_FILE_BYTES = 50 * 1024 * 1024  // 読み込める作業ファイルの上限
const SVG_NS = 'http://www.w3.org/2000/svg'
/** SVG書き出し時の基本最適化（矩形統合は buildSvgString 側で行う） */
const SVG_EXPORT_OPTIMIZE_OPTIONS: SvgOptimizeOptions = {
  comments: true, metadata: true, whitespace: true, numbers: true, colors: true, mergeRects: false,
}

const AUTOSAVE_DB_NAME     = 'pixel-studio'
const AUTOSAVE_STORE_NAME  = 'autosave'
const AUTOSAVE_KEY         = 'current'
const AUTOSAVE_IDLE_MS     = 2000   // 操作が止まってから保存するまでの時間
const AUTOSAVE_MAX_WAIT_MS = 10000  // 連続操作中でも、これだけ経ったら保存する
const AUTOSAVE_RETRY_MS    = 500    // 描画中だった場合に、保存を再試行する間隔

// ============================================================
// 状態
// ============================================================

// キャンバス設定
const canvasWidth  = ref(32)
const canvasHeight = ref(32)
const selectedPresetIndex = ref(3) // 32×32
const customWidth  = ref(32)
const customHeight = ref(32)

// ピクセルデータ（メインレイヤー）
const pixels = ref<PixelData>({})

// 下絵レイヤー
const underlay = ref<UnderlayLayer>({
  image: null,
  opacity: 0.5,
  visible: true,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
})

// 表示設定
const zoom        = ref(DEFAULT_ZOOM_SMALL)
const panX        = ref(0)
const panY        = ref(0)
const showGrid    = ref(true)
const showBgCheck = ref(true)
const bgColor     = ref('#ffffff')

// ツール
const activeTool   = ref<ToolType>('pen')
const penColor     = ref('#000000')
const brushSize    = ref(1)
const isDrawing    = ref(false)
const lastDrawCell = ref<string | null>(null)

// パン操作
const isPanning      = ref(false)
const panStartX      = ref(0)
const panStartY      = ref(0)
const panStartOffsetX = ref(0)
const panStartOffsetY = ref(0)

// キャンバス DOM
const canvasContainerRef = ref<HTMLElement | null>(null)
const mainCanvasRef      = ref<HTMLCanvasElement | null>(null)
const underlayCanvasRef  = ref<HTMLCanvasElement | null>(null)
const gridCanvasRef      = ref<HTMLCanvasElement | null>(null)
const selectionCanvasRef = ref<HTMLCanvasElement | null>(null)
const cursorCanvasRef    = ref<HTMLCanvasElement | null>(null)

// 選択範囲（自動選択ツール）
const selectMode   = ref<SelectMode>('add')
const selectionSet = ref<Set<string>>(new Set())
const hasSelection = computed(() => selectionSet.value.size > 0)
let   marchingRafId: number | null = null
let   marchingOffset = 0

// カーソルプレビュー（ペン・消しゴム）
const cursorCell = ref<{ x: number; y: number } | null>(null)

// キャンバス新規作成ダイアログ
const showNewCanvasDialog = ref(false)
const newWidth    = ref(32)
const newHeight   = ref(32)
const newPresetIndex = ref(3)
const newCustomWidth  = ref(32)
const newCustomHeight = ref(32)

// インポート
const showImportPanel  = ref(false)
const importFileInput  = ref<HTMLInputElement | null>(null)
const importImageSrc   = ref<string | null>(null)
const importImageEl    = ref<HTMLImageElement | null>(null)
const importNaturalW   = ref(0)
const importNaturalH   = ref(0)
const importSettings   = ref<ImportSettings>({
  mode: 'convert',
  fitMode: 'contain',
  targetWidth: 32,
  targetHeight: 32,
  keepAspect: true,
  preserveTransparency: true,
})
const importPresetIndex = ref(3)
const importCustomW = ref(32)
const importCustomH = ref(32)
const importProject = ref<LoadedProject | null>(null)  // 読み込み待ちの作業ファイル（JSON）
const importError   = ref('')
const importSvgText = ref('')  // 貼り付けた SVG コード / パス

// エクスポート
const showExportPanel  = ref(false)
const exportSettings   = ref<ExportSettings>({
  format: 'png',
  scale: 1,
  quality: 0.92,
  bgColor: '#ffffff',
  transparent: true,
  includeSvgOptimize: true,
  mergeSvgPaths: true,
  includeUnderlay: true,
})
const fileSizes  = ref<FileSizeInfo>({ png: '', jpeg: '', webp: '', svg: '', svgCode: '', faviconLink: '', json: '' })
const copiedState = ref<Record<string, boolean>>({})
const copyFailedState = ref<Record<string, boolean>>({})

// ファイル名
const fileName = ref('pixel-art')

// ============================================================
// 算出プロパティ
// ============================================================

const isCustomPreset = computed(() => CANVAS_PRESETS[selectedPresetIndex.value]?.width === -1)
const isNewCustomPreset = computed(() => CANVAS_PRESETS[newPresetIndex.value]?.width === -1)
const isImportCustomPreset = computed(() => CANVAS_PRESETS[importPresetIndex.value]?.width === -1)

const totalDots = computed(() => canvasWidth.value * canvasHeight.value)
const usedDots  = computed(() => Object.values(pixels.value).filter(c => c !== '').length)
const transDots = computed(() => totalDots.value - usedDots.value)
const colorCount = computed(() => new Set(Object.values(pixels.value).filter(c => c !== '')).size)

const canvasPixelWidth  = computed(() => canvasWidth.value  * zoom.value)
const canvasPixelHeight = computed(() => canvasHeight.value * zoom.value)

// ============================================================
// キャンバス描画
// ============================================================

function renderAll() {
  renderMain()
  renderUnderlay()
  renderGrid()
  renderSelection()
}

function renderMain() {
  const canvas = mainCanvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  for (let y = 0; y < canvasHeight.value; y++) {
    for (let x = 0; x < canvasWidth.value; x++) {
      const color = pixels.value[`${x},${y}`]
      if (color) {
        ctx.fillStyle = color
        ctx.fillRect(x * zoom.value, y * zoom.value, zoom.value, zoom.value)
      }
    }
  }
}

function renderUnderlay() {
  const canvas = underlayCanvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (!underlay.value.image || !underlay.value.visible) return
  ctx.globalAlpha = underlay.value.opacity
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(
    underlay.value.image,
    underlay.value.x * zoom.value,
    underlay.value.y * zoom.value,
    underlay.value.width  * zoom.value,
    underlay.value.height * zoom.value,
  )
  ctx.globalAlpha = 1
}

function renderGrid() {
  const canvas = gridCanvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (!showGrid.value || zoom.value < 3) return
  ctx.strokeStyle = 'rgba(128,128,128,0.4)'
  ctx.lineWidth = 0.5
  for (let x = 0; x <= canvasWidth.value; x++) {
    ctx.beginPath()
    ctx.moveTo(x * zoom.value, 0)
    ctx.lineTo(x * zoom.value, canvasHeight.value * zoom.value)
    ctx.stroke()
  }
  for (let y = 0; y <= canvasHeight.value; y++) {
    ctx.beginPath()
    ctx.moveTo(0, y * zoom.value)
    ctx.lineTo(canvasWidth.value * zoom.value, y * zoom.value)
    ctx.stroke()
  }
}

// ============================================================
// 選択範囲（マーチングアンツ）
// ============================================================

function renderSelection(offset = 0) {
  const canvas = selectionCanvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (selectionSet.value.size === 0) return

  const z = zoom.value
  ctx.lineWidth   = Math.max(1, Math.min(2, z / 8))
  ctx.strokeStyle = '#fff'
  ctx.setLineDash([4, 4])

  // 各選択セルの4辺のうち、隣が選択外の辺だけを描く（境界線のみ）
  for (const key of selectionSet.value) {
    const [x, y] = key.split(',').map(Number)
    const neighbors = [
      { dx: 0, dy: -1, x1: x,   y1: y,   x2: x+1, y2: y   },  // 上辺
      { dx: 0, dy:  1, x1: x,   y1: y+1, x2: x+1, y2: y+1 },  // 下辺
      { dx: -1,dy:  0, x1: x,   y1: y,   x2: x,   y2: y+1 },  // 左辺
      { dx:  1,dy:  0, x1: x+1, y1: y,   x2: x+1, y2: y+1 },  // 右辺
    ]
    for (const n of neighbors) {
      const nk = `${x + n.dx},${y + n.dy}`
      if (!selectionSet.value.has(nk)) {
        ctx.setLineDash([4, 4])
        ctx.lineDashOffset = -offset

        // 白の下に黒を引いて視認性を上げる
        ctx.strokeStyle = '#000'
        ctx.setLineDash([4, 4])
        ctx.lineDashOffset = -offset + 4
        ctx.beginPath()
        ctx.moveTo(n.x1 * z, n.y1 * z)
        ctx.lineTo(n.x2 * z, n.y2 * z)
        ctx.stroke()

        ctx.strokeStyle = '#fff'
        ctx.setLineDash([4, 4])
        ctx.lineDashOffset = -offset
        ctx.beginPath()
        ctx.moveTo(n.x1 * z, n.y1 * z)
        ctx.lineTo(n.x2 * z, n.y2 * z)
        ctx.stroke()
      }
    }
  }
  ctx.setLineDash([])
}

/** マーチングアンツのアニメーションループ開始 */
function startMarchingAnts() {
  stopMarchingAnts()
  const step = () => {
    marchingOffset = (marchingOffset + 0.3) % 8
    renderSelection(marchingOffset)
    marchingRafId = requestAnimationFrame(step)
  }
  marchingRafId = requestAnimationFrame(step)
}

/** アニメーション停止 */
function stopMarchingAnts() {
  if (marchingRafId !== null) {
    cancelAnimationFrame(marchingRafId)
    marchingRafId = null
  }
}

// ============================================================
// カーソルプレビュー（ブラシサイズ可視化）
// ============================================================

function renderCursor(cellX: number | null, cellY: number | null) {
  const canvas = cursorCanvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  if (cellX === null || cellY === null) return
  if (activeTool.value !== 'pen' && activeTool.value !== 'eraser') return

  const z    = zoom.value
  const half = Math.floor((brushSize.value - 1) / 2)
  const x0   = (cellX - half) * z
  const y0   = (cellY - half) * z
  const size = brushSize.value * z

  // 半透明の塗り
  ctx.fillStyle = activeTool.value === 'eraser'
    ? 'rgba(255, 80, 80, 0.20)'
    : 'rgba(88, 166, 255, 0.18)'
  ctx.fillRect(x0, y0, size, size)

  // 枠線（白＋黒の二重線で視認性確保）
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(0,0,0,0.6)'
  ctx.strokeRect(x0 + 0.5, y0 + 0.5, size - 1, size - 1)
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'
  ctx.strokeRect(x0 + 1.5, y0 + 1.5, size - 3, size - 3)

  // ポインターのあるマス（ブラシの基準）の中心に印を付ける。
  // 太さが偶数のときは、範囲の中心とずれるため、基準のマスがどこかを示す
  const cx = cellX * z + z / 2
  const cy = cellY * z + z / 2
  const r  = Math.max(1, Math.min(3, z / 4))
  ctx.fillStyle = 'rgba(0,0,0,0.8)'
  ctx.fillRect(cx - r - 1, cy - r - 1, (r + 1) * 2, (r + 1) * 2)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2)
}

/**
 * 自動選択：クリック地点から隣接同色領域を選択範囲に追加、または除外する
 * mode = 'add' で追加、'subtract' で除外
 */
function autoSelect(startX: number, startY: number, mode: SelectMode = 'add') {
  const targetColor = pixels.value[`${startX},${startY}`] ?? ''
  const stack: [number, number][] = [[startX, startY]]
  const visited = new Set<string>()

  while (stack.length > 0) {
    const [cx, cy] = stack.pop()!
    const ck = `${cx},${cy}`
    if (visited.has(ck)) continue
    if (cx < 0 || cy < 0 || cx >= canvasWidth.value || cy >= canvasHeight.value) continue
    const c = pixels.value[ck] ?? ''
    if (c !== targetColor) continue
    visited.add(ck)
    if (mode === 'add') selectionSet.value.add(ck)
    else                selectionSet.value.delete(ck)
    stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1])
  }
  // Set のミューテーションを Vue に伝えるため新しい Set に差し替え
  selectionSet.value = new Set(selectionSet.value)
  nextTick(() => {
    if (selectionSet.value.size > 0) startMarchingAnts()
    else renderSelection() // 全て除外された場合は描画を消す
  })
}

/** 選択解除ボタン用：履歴に積んでから解除するので Cmd+Z で戻せる */
function clearSelectionWithHistory() {
  if (!hasSelection.value) return
  pushHistory()
  clearSelection()
}

/** 選択解除 */
function clearSelection() {
  selectionSet.value = new Set()
  stopMarchingAnts()
  const canvas = selectionCanvasRef.value
  if (canvas) {
    const ctx = canvas.getContext('2d')
    ctx?.clearRect(0, 0, canvas.width, canvas.height)
  }
}

// ============================================================
// 色検索・点滅ハイライト
// ============================================================

const HIGHLIGHT_PERIOD_MS      = 2000  // 点滅 1 周期
const SIMILAR_COLOR_DISTANCE   = 32   // 「似た色」とみなす RGB 距離（最大 441）
const USED_COLORS_LIMIT        = 200  // 色一覧に表示する最大数

interface UsedColor {
  color: string
  count: number
}

const highlightCanvasRef = ref<HTMLCanvasElement | null>(null)
const highlightColors    = ref<Set<string>>(new Set())
const hoverSwatch        = ref<UsedColor | null>(null)
const searchColor        = ref('#ff0000')
const searchColorText    = ref('#ff0000')
let   highlightRafId: number | null = null

/** "#abc" / "abcdef" / "#ABCDEF" を "#abcdef" に正規化。不正なら null */
function normalizeHex(input: string): string | null {
  let s = input.trim().toLowerCase().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/.test(s)) s = s.split('').map(ch => ch + ch).join('')
  return /^[0-9a-f]{6}$/.test(s) ? `#${s}` : null
}

function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
}

/** 色ごとの使用ドット数 */
const colorCountMap = computed(() => {
  const map = new Map<string, number>()
  for (const c of Object.values(pixels.value)) {
    if (!c) continue
    const key = c.toLowerCase()
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  return map
})

/** 色一覧：使用数の多い上位 N 色を、近い色が隣り合うよう（グレー→色相→明度）に並べる */
const usedColors = computed<UsedColor[]>(() => {
  const list = Array.from(colorCountMap.value, ([color, count]) => ({ color, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, USED_COLORS_LIMIT)

  const sortKey = (hex: string): [number, number, number] => {
    const [r, g, b] = hexToRgb(hex).map(v => v / 255)
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const l = (max + min) / 2
    const d = max - min
    if (d < 0.08) return [0, 0, l]  // ほぼ無彩色
    let h = 0
    if (max === r)      h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else                h = (r - g) / d + 4
    return [1, (h * 60 + 360) % 360, l]
  }

  return list.sort((a, b) => {
    const ka = sortKey(a.color)
    const kb = sortKey(b.color)
    return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2]
  })
})

const usedColorOverflow = computed(() => Math.max(0, colorCountMap.value.size - USED_COLORS_LIMIT))

/** 指定中の色が使われているセル座標（キャンバス範囲内のみ） */
const highlightCells = computed<[number, number][]>(() => {
  if (highlightColors.value.size === 0) return []
  const cells: [number, number][] = []
  for (const [key, color] of Object.entries(pixels.value)) {
    if (!color || !highlightColors.value.has(color.toLowerCase())) continue
    const [x, y] = key.split(',').map(Number)
    if (x < canvasWidth.value && y < canvasHeight.value) cells.push([x, y])
  }
  return cells
})

/** 色の点滅指定を切り替え（ON/OFF） */
function toggleHighlightColor(color: string) {
  const next = new Set(highlightColors.value)
  if (next.has(color)) next.delete(color)
  else                 next.add(color)
  highlightColors.value = next
}

function removeHighlightColor(color: string) {
  const next = new Set(highlightColors.value)
  next.delete(color)
  highlightColors.value = next
}

function clearHighlightColors() {
  highlightColors.value = new Set()
}

/** カラーピッカー or 色コード入力で指定した色を追加 */
function addSearchColor() {
  const hex = normalizeHex(searchColorText.value)
  if (!hex) return
  searchColor.value = hex
  searchColorText.value = hex
  if (!highlightColors.value.has(hex)) toggleHighlightColor(hex)
}

function onSearchColorPicked() {
  searchColorText.value = searchColor.value
}

/** 指定中の色に近い使用色を、まとめて指定に追加 */
function addSimilarColors() {
  if (highlightColors.value.size === 0) return
  const targets = Array.from(highlightColors.value, hexToRgb)
  const next = new Set(highlightColors.value)
  for (const color of colorCountMap.value.keys()) {
    if (next.has(color)) continue
    const [r, g, b] = hexToRgb(color)
    const near = targets.some(([tr, tg, tb]) =>
      Math.hypot(r - tr, g - tg, b - tb) <= SIMILAR_COLOR_DISTANCE
    )
    if (near) next.add(color)
  }
  highlightColors.value = next
}

/** 点滅中のマスを選択範囲に追加（履歴に積むので Cmd+Z で戻せる） */
function selectHighlightedCells() {
  const cells = highlightCells.value
  if (cells.length === 0) return
  pushHistory()
  const next = new Set(selectionSet.value)
  for (const [x, y] of cells) next.add(`${x},${y}`)
  selectionSet.value = next
  nextTick(() => startMarchingAnts())
}

/** 点滅の 1 フレームを描画（白の半透明と黒の半透明を交互に重ねる。明るい色でも見える） */
function renderHighlight(now: number) {
  const canvas = highlightCanvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const cells = highlightCells.value
  if (cells.length === 0) return

  const phase = (now % HIGHLIGHT_PERIOD_MS) / HIGHLIGHT_PERIOD_MS
  ctx.fillStyle = phase < 0.5 ? 'rgba(255, 255, 255, 0.3)' : 'rgba(0, 0, 0, 0.3)'
  const z = zoom.value
  ctx.beginPath()
  for (const [x, y] of cells) ctx.rect(x * z, y * z, z, z)
  ctx.fill()
}

function startHighlight() {
  stopHighlight()
  const step = (now: number) => {
    renderHighlight(now)
    highlightRafId = requestAnimationFrame(step)
  }
  highlightRafId = requestAnimationFrame(step)
}

function stopHighlight() {
  if (highlightRafId !== null) {
    cancelAnimationFrame(highlightRafId)
    highlightRafId = null
  }
  const canvas = highlightCanvasRef.value
  canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
}

watch(() => highlightColors.value.size, (n) => {
  if (n > 0) startHighlight()
  else       stopHighlight()
})

// ============================================================
// 選択範囲の移動
// ============================================================

let moveBase: MoveBase | null = null
let moveStartCell: { x: number; y: number } | null = null

/** 選択範囲を囲む矩形（左上の座標と大きさ） */
const selectionBounds = computed(() => {
  if (selectionSet.value.size === 0) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const key of selectionSet.value) {
    const [x, y] = key.split(',').map(Number)
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
})

/** 移動の準備：選択範囲の各マスと、今の絵を控えておく */
function beginMove(): MoveBase | null {
  const items: MoveItem[] = []
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const key of selectionSet.value) {
    const [x, y] = key.split(',').map(Number)
    if (x < 0 || y < 0 || x >= canvasWidth.value || y >= canvasHeight.value) continue
    items.push({ x, y, color: pixels.value[key] || undefined })
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  if (items.length === 0) return null
  return { items, pixels: { ...pixels.value }, minX, maxX, minY, maxY, dx: 0, dy: 0, pushed: false }
}

/**
 * 選択範囲を、移動開始時の位置から (dx, dy) だけ動かした状態にする。
 * - 毎回、開始時の絵から作り直すので、動かしている途中で行き来しても絵は壊れない
 * - 選択範囲がキャンバスの外に出ないよう、端で止める
 * - 透明のマスは、移動先の絵を上書きしない。移動元は透明になる
 */
function moveTo(base: MoveBase, dx: number, dy: number) {
  const clampedDx = Math.min(Math.max(dx, -base.minX), canvasWidth.value  - 1 - base.maxX)
  const clampedDy = Math.min(Math.max(dy, -base.minY), canvasHeight.value - 1 - base.maxY)
  if (clampedDx === base.dx && clampedDy === base.dy) return

  // 最初に動いたときに、動かす前の状態を履歴に積む（クリックだけでは積まない）
  if (!base.pushed) {
    pushHistory()
    base.pushed = true
  }

  const restore = (key: string) => {
    const original = base.pixels[key]
    if (original === undefined) delete pixels.value[key]
    else                        pixels.value[key] = original
  }
  // 1. 前回の移動で触ったマスを、開始時の状態に戻す
  for (const it of base.items) {
    restore(`${it.x},${it.y}`)
    restore(`${it.x + base.dx},${it.y + base.dy}`)
  }
  // 2. 移動元を透明にしてから、移動先に描く
  for (const it of base.items) delete pixels.value[`${it.x},${it.y}`]
  for (const it of base.items) {
    if (it.color) pixels.value[`${it.x + clampedDx},${it.y + clampedDy}`] = it.color
  }

  base.dx = clampedDx
  base.dy = clampedDy
  selectionSet.value = new Set(base.items.map(it => `${it.x + clampedDx},${it.y + clampedDy}`))
  renderMain()
}

/** キャンバス上のマス座標（キャンバスの外でも計算する） */
function getCellUnbounded(e: MouseEvent): { x: number; y: number } | null {
  const canvas = cursorCanvasRef.value
  if (!canvas) return null
  const rect = canvas.getBoundingClientRect()
  return {
    x: Math.floor((e.clientX - rect.left) / zoom.value),
    y: Math.floor((e.clientY - rect.top)  / zoom.value),
  }
}

function startMoveDrag(e: MouseEvent) {
  if (!hasSelection.value) return
  const cell = getCellUnbounded(e)
  if (!cell) return
  moveBase = beginMove()
  moveStartCell = moveBase ? cell : null
  isDrawing.value = true  // 自動保存を、ドラッグが終わるまで待たせる
}

function updateMoveDrag(e: MouseEvent) {
  if (!moveBase || !moveStartCell) return
  const cell = getCellUnbounded(e)
  if (!cell) return
  moveTo(moveBase, cell.x - moveStartCell.x, cell.y - moveStartCell.y)
}

function endMoveDrag() {
  moveBase = null
  moveStartCell = null
}

/** X / Y の数値入力で、選択範囲の左上の位置を指定して動かす */
function onSelectionPositionChange(axis: 'x' | 'y', e: Event) {
  const input  = e.target as HTMLInputElement
  const bounds = selectionBounds.value
  if (!bounds) return
  const value = Math.round(Number(input.value))
  if (input.value.trim() !== '' && Number.isFinite(value)) {
    const base = beginMove()
    if (base) moveTo(base, axis === 'x' ? value - bounds.x : 0, axis === 'y' ? value - bounds.y : 0)
  }
  // 端で止まった場合や、不正な入力のときに、入力欄を実際の位置に合わせる
  input.value = String(selectionBounds.value?.[axis] ?? bounds[axis])
}

function initCanvas(w: number, h: number, keepPixels = false) {
  // 履歴には変更前のサイズを残すため、サイズを書き換える前に積む
  if (!keepPixels && Object.keys(pixels.value).length > 0) pushHistory()
  canvasWidth.value  = w
  canvasHeight.value = h
  if (!keepPixels) pixels.value = {}
  // ズームをキャンバスサイズに応じて設定
  const maxDim = Math.max(w, h)
  if (maxDim <= 32)       zoom.value = DEFAULT_ZOOM_SMALL
  else if (maxDim <= 128) zoom.value = DEFAULT_ZOOM_MEDIUM
  else                    zoom.value = DEFAULT_ZOOM_LARGE
  panX.value = 0
  panY.value = 0
  nextTick(() => {
    renderAll()
    if (hasSelection.value) startMarchingAnts()
  })
}

function createNewCanvas() {
  const preset = CANVAS_PRESETS[newPresetIndex.value]
  const w = preset.width === -1 ? newCustomWidth.value : preset.width
  const h = preset.height === -1 ? newCustomHeight.value : preset.height
  if (w < 1 || h < 1 || w > 4096 || h > 4096) return
  underlay.value = { image: null, opacity: 0.5, visible: true, x: 0, y: 0, width: 0, height: 0 }
  clearSelection()
  clearHighlightColors()
  initCanvas(w, h, false)
  showNewCanvasDialog.value = false
}

// ============================================================
// 描画操作
// ============================================================

function getCellFromEvent(e: MouseEvent | Touch): { x: number; y: number } | null {
  const canvas = cursorCanvasRef.value
  if (!canvas) return null
  const rect = canvas.getBoundingClientRect()
  const clientX = 'clientX' in e ? e.clientX : (e as Touch).clientX
  const clientY = 'clientY' in e ? e.clientY : (e as Touch).clientY
  const x = Math.floor((clientX - rect.left) / zoom.value)
  const y = Math.floor((clientY - rect.top)  / zoom.value)
  if (x < 0 || y < 0 || x >= canvasWidth.value || y >= canvasHeight.value) return null
  return { x, y }
}

function applyTool(x: number, y: number) {
  if (activeTool.value === 'pen') {
    applyBrush(x, y, penColor.value)
  } else if (activeTool.value === 'eraser') {
    applyBrush(x, y, null)
  } else if (activeTool.value === 'eyedropper') {
    const color = pixels.value[`${x},${y}`]
    if (color) {
      penColor.value = color
      activeTool.value = 'pen'
    }
  } else if (activeTool.value === 'fill') {
    floodFill(x, y)
  } else if (activeTool.value === 'select') {
    autoSelect(x, y, selectMode.value)
  }
}

/** ブラシサイズ分のセル範囲に色を塗る / 消す（color=null で消去） */
function applyBrush(cx: number, cy: number, color: string | null) {
  const half = Math.floor((brushSize.value - 1) / 2)
  const rest = brushSize.value - 1 - half
  for (let dy = -half; dy <= rest; dy++) {
    for (let dx = -half; dx <= rest; dx++) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || ny < 0 || nx >= canvasWidth.value || ny >= canvasHeight.value) continue
      const key = `${nx},${ny}`
      if (hasSelection.value && !selectionSet.value.has(key)) continue
      if (color === null) {
        delete pixels.value[key]
      } else {
        pixels.value[key] = color
      }
    }
  }
  renderMain()
}

function floodFill(startX: number, startY: number) {
  const targetColor = pixels.value[`${startX},${startY}`] || ''
  const fillColor = penColor.value
  if (targetColor === fillColor) return

  pushHistory()

  const stack: [number, number][] = [[startX, startY]]
  const visited = new Set<string>()

  while (stack.length > 0) {
    const [cx, cy] = stack.pop()!
    const ck = `${cx},${cy}`
    if (visited.has(ck)) continue
    if (cx < 0 || cy < 0 || cx >= canvasWidth.value || cy >= canvasHeight.value) continue
    const c = pixels.value[ck] || ''
    if (c !== targetColor) continue
    visited.add(ck)
    if (fillColor === '') {
      delete pixels.value[ck]
    } else {
      pixels.value[ck] = fillColor
    }
    // 選択範囲がある場合、隣接セルへの展開も範囲内に限定
    const pushCell = (nx: number, ny: number) => {
      if (hasSelection.value && !selectionSet.value.has(`${nx},${ny}`)) return
      stack.push([nx, ny])
    }
    pushCell(cx + 1, cy); pushCell(cx - 1, cy)
    pushCell(cx, cy + 1); pushCell(cx, cy - 1)
  }
  renderMain()
}

// ============================================================
// マウスイベント（描画）
// ============================================================

function onCanvasMouseDown(e: MouseEvent) {
  if (e.button === 1 || (e.button === 0 && e.altKey)) {
    // 中クリック or Alt+左クリック → パン
    isPanning.value = true
    panStartX.value = e.clientX
    panStartY.value = e.clientY
    panStartOffsetX.value = panX.value
    panStartOffsetY.value = panY.value
    return
  }
  if (e.button !== 0) return
  if (activeTool.value === 'move') {
    startMoveDrag(e)
    return
  }
  isDrawing.value = true
  lastDrawCell.value = null
  const cell = getCellFromEvent(e)
  if (cell) {
    lastDrawCell.value = `${cell.x},${cell.y}`
    // ペン・消しゴム・塗りつぶしはストローク開始前に履歴を積む
    // （eyedropper は状態変化なし）
    if (activeTool.value !== 'eyedropper') pushHistory()
    applyTool(cell.x, cell.y)
  }
}

function onCanvasMouseMove(e: MouseEvent) {
  if (isPanning.value) {
    panX.value = panStartOffsetX.value + (e.clientX - panStartX.value)
    panY.value = panStartOffsetY.value + (e.clientY - panStartY.value)
    return
  }

  // 選択範囲のドラッグ移動中
  if (moveBase) {
    updateMoveDrag(e)
    return
  }

  // カーソルプレビュー更新（常時）
  const hoverCell = getCellFromEvent(e)
  if (hoverCell) {
    cursorCell.value = hoverCell
    renderCursor(hoverCell.x, hoverCell.y)
  } else {
    cursorCell.value = null
    renderCursor(null, null)
  }

  if (!isDrawing.value) return
  if (activeTool.value === 'fill' || activeTool.value === 'eyedropper') return
  const cell = getCellFromEvent(e)
  if (!cell) return
  const key = `${cell.x},${cell.y}`
  if (key === lastDrawCell.value) return
  lastDrawCell.value = key
  applyTool(cell.x, cell.y)
}

function onCanvasMouseLeave() {
  cursorCell.value = null
  renderCursor(null, null)
  isDrawing.value  = false
  isPanning.value  = false
}

function onCanvasMouseUp() {
  endMoveDrag()
  isDrawing.value = false
  isPanning.value = false
  lastDrawCell.value = null
}

function onCanvasWheel(e: WheelEvent) {
  e.preventDefault()
  if (e.metaKey || e.ctrlKey) {
    // Cmd / Ctrl + スクロール → ズーム
    const delta = e.deltaY < 0 ? 1 : -1
    zoom.value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom.value + delta))
  } else if (e.shiftKey) {
    // Shift + スクロール → 左右パン
    const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX
    panX.value -= delta
  } else {
    // 通常スクロール → 上下パン
    panY.value -= e.deltaY
  }
}

// ============================================================
// ズーム制御
// ============================================================

function zoomIn()  { zoom.value = Math.min(MAX_ZOOM, zoom.value + 1) }
function zoomOut() { zoom.value = Math.max(MIN_ZOOM, zoom.value - 1) }
function resetView() {
  const maxDim = Math.max(canvasWidth.value, canvasHeight.value)
  if (maxDim <= 32)       zoom.value = DEFAULT_ZOOM_SMALL
  else if (maxDim <= 128) zoom.value = DEFAULT_ZOOM_MEDIUM
  else                    zoom.value = DEFAULT_ZOOM_LARGE
  panX.value = 0
  panY.value = 0
}

// ============================================================
// 画像インポート
// ============================================================

function onImportFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  handleImportFile(file)
}

function onImportDrop(e: DragEvent) {
  e.preventDefault()
  const file = e.dataTransfer?.files[0]
  if (!file) return
  handleImportFile(file)
}

/** 作業ファイル（JSON）を検証し、読み込み待ちとして保持する */
function handleProjectFile(file: File) {
  if (file.size > PROJECT_MAX_FILE_BYTES) {
    importError.value = 'ファイルが大きすぎます（上限 50MB）。'
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    const result = parseProjectJson(String(reader.result))
    if (result.ok) importProject.value = result.project
    else           importError.value = result.error
  }
  reader.onerror = () => { importError.value = 'ファイルの読み込みに失敗しました。' }
  reader.readAsText(file)
}

/** 読み込み待ちの作業ファイルを現在のキャンバスに反映する（Undo で戻せる） */
function applyProject(p: LoadedProject) {
  pushHistory()
  clearSelection()
  clearHighlightColors()

  canvasWidth.value  = p.width
  canvasHeight.value = p.height
  pixels.value       = p.pixels
  bgColor.value      = p.bgColor
  showBgCheck.value  = p.showBgCheck
  fileName.value     = p.name
  resetView()

  if (p.underlay) {
    const u = p.underlay
    const img = new Image()
    img.onload = () => {
      underlay.value = { image: img, opacity: u.opacity, visible: u.visible, x: u.x, y: u.y, width: u.width, height: u.height }
      nextTick(() => renderUnderlay())
    }
    img.src = u.src
  } else {
    underlay.value = { image: null, opacity: 0.5, visible: true, x: 0, y: 0, width: 0, height: 0 }
  }

  importProject.value = null
  showImportPanel.value = false
  nextTick(() => renderAll())
}

function handleImportFile(file: File) {
  resetImportSelection()

  if (/\.json$/i.test(file.name) || file.type === 'application/json') {
    handleProjectFile(file)
    return
  }
  const allowed = ['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp']
  if (!allowed.includes(file.type) && !file.name.match(/\.(svg|png|jpe?g|webp)$/i)) {
    importError.value = '対応していない形式です。SVG / PNG / JPEG / WebP / JSON を選んでください。'
    return
  }
  const reader = new FileReader()
  reader.onload = () => { setImportImage(String(reader.result)) }
  reader.readAsDataURL(file)
}

/** 前回のインポート選択（画像・作業ファイル・エラー）をすべてリセット */
function resetImportSelection() {
  importProject.value  = null
  importError.value    = ''
  importImageSrc.value = null
  importImageEl.value  = null
}

/** 画像の Data URL を読み込み、インポート設定の対象にする（ファイル選択・SVG貼り付けで共通） */
function setImportImage(src: string) {
  importImageSrc.value = src
  const img = new Image()
  img.onload = () => {
    importImageEl.value = img
    importNaturalW.value = img.naturalWidth
    importNaturalH.value = img.naturalHeight
    // デフォルトターゲットをキャンバスに合わせる
    importSettings.value.targetWidth  = canvasWidth.value
    importSettings.value.targetHeight = canvasHeight.value
    importCustomW.value = canvasWidth.value
    importCustomH.value = canvasHeight.value
  }
  img.onerror = () => {
    importImageSrc.value = null
    importError.value = '画像として読み込めませんでした。'
  }
  img.src = src
}

/** 貼り付けたテキスト（SVGコード・<path>タグ・パスの d 値）を読み込む */
function loadSvgFromText() {
  resetImportSelection()
  const result = buildSvgFromText(importSvgText.value)
  if (!result.ok) {
    importError.value = result.error
    return
  }
  setImportImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(result.svg))
}

/** 描画内容の外接矩形を測る。線（stroke）の太さの分は余白として加える */
function measureSvgBBox(svg: Element): { x: number; y: number; width: number; height: number } | null {
  const host = document.createElement('div')
  host.style.cssText = 'position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;visibility:hidden'
  const clone = document.importNode(svg, true) as unknown as SVGSVGElement
  host.appendChild(clone)
  document.body.appendChild(host)
  try {
    const box = clone.getBBox()
    let pad = 0
    for (const el of [clone as Element, ...Array.from(clone.querySelectorAll('*'))]) {
      const stroke = el.getAttribute('stroke')
      if (stroke && stroke !== 'none') {
        pad = Math.max(pad, (parseFloat(el.getAttribute('stroke-width') ?? '1') || 1) / 2)
      }
    }
    const width  = box.width  + pad * 2
    const height = box.height + pad * 2
    if (!(width > 0) || !(height > 0)) return null
    return { x: box.x - pad, y: box.y - pad, width, height }
  } catch {
    return null
  } finally {
    host.remove()
  }
}

/**
 * 貼り付けられたテキストから、読み込み用の SVG 文字列を作る。
 * 受け付ける形: SVGコード全体 / <path> などの要素 / パスの d 値だけ
 */
function buildSvgFromText(text: string): SvgTextResult {
  const fail = (error: string): SvgTextResult => ({ ok: false, error })
  const t = text.trim()
  if (!t) return fail('SVGコードまたはパスを貼り付けてください。')

  let source: string
  if (/<svg[\s>]/i.test(t)) {
    source = /<svg[^>]*\sxmlns\s*=/i.test(t) ? t : t.replace(/<svg/i, `<svg xmlns="${SVG_NS}"`)
  } else if (t.startsWith('<')) {
    source = `<svg xmlns="${SVG_NS}">${t}</svg>`
  } else if (/^[MmLlHhVvCcSsQqTtAaZz0-9eE\s,.+-]+$/.test(t)) {
    source = `<svg xmlns="${SVG_NS}"><path d="${t}"/></svg>`
  } else {
    return fail('SVGとして読み取れませんでした。SVGコード、<path>タグ、またはパスの d 値を貼り付けてください。')
  }

  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  if (doc.querySelector('parsererror')) return fail('SVGの書き方が正しくないため、読み込めませんでした。')
  const root = doc.documentElement
  if (root.localName !== 'svg') return fail('SVGとして読み取れませんでした。')

  // スクリプトやイベント属性を取り除く
  doc.querySelectorAll('script, foreignObject').forEach(el => el.remove())
  doc.querySelectorAll('*').forEach(el => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim().toLowerCase()
      const isScriptLink = (name === 'href' || name === 'xlink:href') && value.startsWith('javascript:')
      if (name.startsWith('on') || isScriptLink) el.removeAttribute(attr.name)
    }
  })

  // 画像として読み込めるよう、viewBox と width / height をそろえる
  const positive = (v: string | null): number | null => {
    if (!v || v.includes('%')) return null
    const n = parseFloat(v)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  const parseViewBox = (v: string | null): number[] | null => {
    const parts = v ? v.trim().split(/[\s,]+/).map(Number) : []
    return parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0 ? parts : null
  }

  let viewBox = parseViewBox(root.getAttribute('viewBox'))
  if (!viewBox) {
    const w = positive(root.getAttribute('width'))
    const h = positive(root.getAttribute('height'))
    if (w && h) {
      viewBox = [0, 0, w, h]
    } else {
      const box = measureSvgBBox(root)
      if (!box) return fail('図形の大きさを取得できませんでした。パスの内容を確認してください。')
      viewBox = [box.x, box.y, box.width, box.height]
    }
    root.setAttribute('viewBox', viewBox.join(' '))
  }
  if (!positive(root.getAttribute('width')) || !positive(root.getAttribute('height'))) {
    root.setAttribute('width', String(viewBox[2]))
    root.setAttribute('height', String(viewBox[3]))
  }

  return { ok: true, svg: new XMLSerializer().serializeToString(root) }
}

function getImportTargetSize(): { w: number; h: number } {
  const preset = CANVAS_PRESETS[importPresetIndex.value]
  if (preset.width === -1) return { w: importCustomW.value, h: importCustomH.value }
  return { w: preset.width, h: preset.height }
}

function applyImport() {
  if (importProject.value) {
    applyProject(importProject.value)
    return
  }
  const img = importImageEl.value
  if (!img) return
  const { w, h } = getImportTargetSize()
  if (w < 1 || h < 1) return

  if (importSettings.value.mode === 'underlay') {
    // 下絵として配置
    underlay.value = {
      image: img,
      opacity: 0.5,
      visible: true,
      x: 0,
      y: 0,
      width: canvasWidth.value,
      height: canvasHeight.value,
    }
    nextTick(() => renderUnderlay())
    showImportPanel.value = false
    return
  }

  // ドット絵に変換
  const offscreen = document.createElement('canvas')
  offscreen.width  = w
  offscreen.height = h
  const ctx = offscreen.getContext('2d')!
  ctx.imageSmoothingEnabled = false

  const fit = importSettings.value.fitMode
  const nw = importNaturalW.value
  const nh = importNaturalH.value

  if (fit === 'contain') {
    const scale = Math.min(w / nw, h / nh)
    const dw = Math.round(nw * scale)
    const dh = Math.round(nh * scale)
    const dx = Math.round((w - dw) / 2)
    const dy = Math.round((h - dh) / 2)
    ctx.drawImage(img, dx, dy, dw, dh)
  } else if (fit === 'stretch') {
    ctx.drawImage(img, 0, 0, w, h)
  } else {
    // crop
    const scale = Math.max(w / nw, h / nh)
    const dw = Math.round(nw * scale)
    const dh = Math.round(nh * scale)
    const dx = Math.round((w - dw) / 2)
    const dy = Math.round((h - dh) / 2)
    ctx.drawImage(img, dx, dy, dw, dh)
  }

  const imageData = ctx.getImageData(0, 0, w, h)
  const newPixels: PixelData = {}
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const i = (py * w + px) * 4
      const r = imageData.data[i]
      const g = imageData.data[i + 1]
      const b = imageData.data[i + 2]
      const a = imageData.data[i + 3]
      if (importSettings.value.preserveTransparency && a < 128) continue
      newPixels[`${px},${py}`] = `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`
    }
  }

  initCanvas(w, h, false)
  pixels.value = newPixels
  redoStack.value = []
  nextTick(() => {
    renderAll()
    // 選択範囲が残っていればアニメーションを canvas サイズ変更後に再起動
    if (hasSelection.value) startMarchingAnts()
  })
  showImportPanel.value = false
}

function onImportAspectChange() {
  if (!importSettings.value.keepAspect) return
  const ratio = importNaturalH.value / importNaturalW.value
  importCustomH.value = Math.max(1, Math.round(importCustomW.value * ratio))
}

// ============================================================
// エクスポート
// ============================================================

function buildExportCanvas(format: ExportFormat, scale: number): HTMLCanvasElement {
  const w = canvasWidth.value  * scale
  const h = canvasHeight.value * scale
  const canvas = document.createElement('canvas')
  canvas.width  = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = false

  // 背景
  if (!exportSettings.value.transparent || format === 'jpeg') {
    ctx.fillStyle = exportSettings.value.bgColor
    ctx.fillRect(0, 0, w, h)
  }

  // ピクセル描画
  for (let y = 0; y < canvasHeight.value; y++) {
    for (let x = 0; x < canvasWidth.value; x++) {
      const color = pixels.value[`${x},${y}`]
      if (color) {
        ctx.fillStyle = color
        ctx.fillRect(x * scale, y * scale, scale, scale)
      }
    }
  }
  return canvas
}

function buildSvgString(optimize: boolean): string {
  const w = canvasWidth.value
  const h = canvasHeight.value
  const rects: string[] = []

  if (optimize) {
    // 連続する同色ピクセルを横方向にまとめる
    const runs: SvgRectItem[] = []
    for (let y = 0; y < h; y++) {
      let x = 0
      while (x < w) {
        const color = pixels.value[`${x},${y}`]
        if (!color) { x++; continue }
        let run = 1
        while (x + run < w && pixels.value[`${x + run},${y}`] === color) run++
        runs.push({ x, y, width: run, height: 1, fill: color })
        x += run
      }
    }
    if (exportSettings.value.mergeSvgPaths) {
      // 色ごとに 1 つの <path> へ統合（ピクセルは重ならないため見た目は変わらない）
      for (const p of mergeRectsToPaths(runs)) rects.push(`<path fill="${p.fill}" d="${p.d}"/>`)
    } else {
      for (const r of runs) rects.push(`<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="${r.fill}"/>`)
    }
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const color = pixels.value[`${x},${y}`]
        if (color) rects.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${color}"/>`)
      }
    }
  }

  const bgRect = (!exportSettings.value.transparent)
    ? `<rect width="${w}" height="${h}" fill="${exportSettings.value.bgColor}"/>`
    : ''

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${bgRect}${rects.join('')}</svg>`
  if (!optimize) return svg
  // 基本最適化（数値整理・カラーコード短縮・空白削除）。失敗時は未最適化のまま返す
  try {
    return optimizeSvg(svg, SVG_EXPORT_OPTIMIZE_OPTIONS).svg
  } catch {
    return svg
  }
}

async function computeFileSizes() {
  const scale = exportSettings.value.scale || 1
  const canvas = buildExportCanvas('png', scale)

  fileSizes.value.png  = await canvasToSize(canvas, 'image/png', 1)
  fileSizes.value.jpeg = await canvasToSize(canvas, 'image/jpeg', exportSettings.value.quality)
  fileSizes.value.webp = await canvasToSize(canvas, 'image/webp', exportSettings.value.quality)

  const svgStr = buildSvgString(exportSettings.value.includeSvgOptimize)
  const svgBytes = new TextEncoder().encode(svgStr).length
  fileSizes.value.svg = formatBytes(svgBytes)
  fileSizes.value.svgCode = formatBytes(svgBytes)

  const faviconLink = buildFaviconLink(svgStr)
  const faviconBytes = new TextEncoder().encode(faviconLink).length
  fileSizes.value.faviconLink = formatBytes(faviconBytes)

  const jsonBytes = new TextEncoder().encode(buildProjectJson(exportSettings.value.includeUnderlay)).length
  fileSizes.value.json = formatBytes(jsonBytes)
}

function canvasToSize(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<string> {
  return new Promise(resolve => {
    canvas.toBlob(blob => {
      resolve(blob ? formatBytes(blob.size) : '—')
    }, mime, quality)
  })
}

function buildFaviconLink(svgStr: string): string {
  const encoded = svgStr
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    .replace(/%/g, '%25')
    .replace(/#/g, '%23')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')
  return `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encoded}">`
}

async function downloadExport() {
  const fmt   = exportSettings.value.format
  const scale = exportSettings.value.scale || 1

  if (fmt === 'json') {
    const blob = new Blob([buildProjectJson(exportSettings.value.includeUnderlay)], { type: 'application/json' })
    triggerDownload(URL.createObjectURL(blob), `${safeFileName.value}.json`, true)
    return
  }

  if (fmt === 'svg') {
    const svgStr = buildSvgString(exportSettings.value.includeSvgOptimize)
    const blob = new Blob([svgStr], { type: 'image/svg+xml' })
    triggerDownload(URL.createObjectURL(blob), `${safeFileName.value}.svg`, true)
    return
  }

  const canvas = buildExportCanvas(fmt, scale)
  const mime = fmt === 'jpeg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png'
  const ext  = fmt === 'jpeg' ? 'jpg' : fmt
  canvas.toBlob(blob => {
    if (!blob) return
    triggerDownload(URL.createObjectURL(blob), `${safeFileName.value}.${ext}`, true)
  }, mime, exportSettings.value.quality)
}

// ============================================================
// ファイル名・作業ファイル（JSON）
// ============================================================

/** ファイル名に使えない文字を除いて整える */
function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().replace(/^\.+/, '').slice(0, 100)
}

/** ダウンロード時に実際に使うファイル名（拡張子なし） */
const safeFileName = computed(() => sanitizeFileName(fileName.value) || 'pixel-art')

/** エクスポート形式に対応する拡張子 */
const exportExt = computed(() => exportSettings.value.format === 'jpeg' ? 'jpg' : exportSettings.value.format)

/**
 * 作業ファイル（JSON）を作る。
 * 色は一覧（palette）にまとめ、ドットは左上から右下へ「パレット番号と連続数」で持つ。
 * 色は変換せずそのまま保存するので、読み込み直しても元と同じ状態に戻る。
 */
function buildProjectJson(includeUnderlay: boolean): string {
  const w = canvasWidth.value
  const h = canvasHeight.value
  const palette: string[] = []
  const indexOf = new Map<string, number>()
  const data: number[] = []
  let runIdx = -2
  let runLen = 0

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const raw = pixels.value[`${x},${y}`]
      let idx = -1
      if (raw) {
        const color = raw.toLowerCase()
        let i = indexOf.get(color)
        if (i === undefined) {
          i = palette.length
          palette.push(color)
          indexOf.set(color, i)
        }
        idx = i
      }
      if (idx === runIdx) {
        runLen++
      } else {
        if (runLen > 0) data.push(runIdx, runLen)
        runIdx = idx
        runLen = 1
      }
    }
  }
  if (runLen > 0) data.push(runIdx, runLen)

  const u = underlay.value
  const project: ProjectFile = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: safeFileName.value,
    width: w,
    height: h,
    palette,
    data,
    bgColor: bgColor.value,
    showBgCheck: showBgCheck.value,
    underlay: includeUnderlay && u.image
      ? { src: u.image.src, opacity: u.opacity, visible: u.visible, x: u.x, y: u.y, width: u.width, height: u.height }
      : null,
  }
  return JSON.stringify(project)
}

/** 作業ファイル（JSON）を検証して読み込む。外部から来るファイルなので全項目を確認する */
function parseProjectJson(text: string): ParseProjectResult {
  const fail = (error: string): ParseProjectResult => ({ ok: false, error })

  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return fail('JSONとして読み込めませんでした。ファイルが壊れている可能性があります。')
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return fail('PixelStudioの作業ファイルではありません。')
  }
  const o = raw as Record<string, unknown>
  if (o.format !== PROJECT_FORMAT) return fail('PixelStudioの作業ファイルではありません。')
  if (typeof o.version !== 'number' || !Number.isInteger(o.version) || o.version < 1) {
    return fail('バージョン情報が不正です。')
  }
  if (o.version > PROJECT_VERSION) return fail('このファイルは新しいバージョンで作られているため、読み込めません。')

  const w = o.width
  const h = o.height
  if (
    typeof w !== 'number' || typeof h !== 'number' ||
    !Number.isInteger(w) || !Number.isInteger(h) ||
    w < 1 || h < 1 || w > MAX_CANVAS_SIZE || h > MAX_CANVAS_SIZE
  ) {
    return fail(`キャンバスサイズが不正です（1〜${MAX_CANVAS_SIZE}）。`)
  }
  const total = w * h

  if (!Array.isArray(o.palette) || o.palette.length > total) return fail('色データが不正です。')
  const palette: string[] = []
  for (const c of o.palette) {
    const hex = typeof c === 'string' ? normalizeHex(c) : null
    if (!hex) return fail('色データが不正です。')
    palette.push(hex)
  }

  if (!Array.isArray(o.data) || o.data.length % 2 !== 0) return fail('ドットデータが不正です。')
  const loaded: PixelData = {}
  const usedIdx = new Set<number>()
  let pos = 0
  let usedDots = 0
  for (let i = 0; i < o.data.length; i += 2) {
    const idx = o.data[i]
    const len = o.data[i + 1]
    if (
      typeof idx !== 'number' || typeof len !== 'number' ||
      !Number.isInteger(idx) || !Number.isInteger(len) ||
      idx < -1 || idx >= palette.length || len < 1 || pos + len > total
    ) {
      return fail('ドットデータが不正です。')
    }
    if (idx >= 0) {
      usedIdx.add(idx)
      usedDots += len
      const color = palette[idx]
      for (let p = pos; p < pos + len; p++) {
        loaded[`${p % w},${Math.floor(p / w)}`] = color
      }
    }
    pos += len
  }
  if (pos !== total) return fail('ドットデータの数がキャンバスサイズと合いません。')

  let underlayData: ProjectUnderlay | null = null
  if (o.underlay !== null && o.underlay !== undefined) {
    if (typeof o.underlay !== 'object' || Array.isArray(o.underlay)) return fail('下絵データが不正です。')
    const u = o.underlay as Record<string, unknown>
    const nums = [u.opacity, u.x, u.y, u.width, u.height]
    if (
      typeof u.src !== 'string' ||
      !/^data:image\/(png|jpeg|webp|svg\+xml)[;,]/.test(u.src) ||
      !nums.every(n => typeof n === 'number' && Number.isFinite(n)) ||
      typeof u.visible !== 'boolean'
    ) {
      return fail('下絵データが不正です。')
    }
    underlayData = {
      src: u.src,
      opacity: Math.min(1, Math.max(0, u.opacity as number)),
      visible: u.visible,
      x: u.x as number,
      y: u.y as number,
      width: u.width as number,
      height: u.height as number,
    }
  }

  return {
    ok: true,
    project: {
      name: (typeof o.name === 'string' ? sanitizeFileName(o.name) : '') || 'pixel-art',
      width: w,
      height: h,
      pixels: loaded,
      bgColor: (typeof o.bgColor === 'string' ? normalizeHex(o.bgColor) : null) ?? '#ffffff',
      showBgCheck: typeof o.showBgCheck === 'boolean' ? o.showBgCheck : true,
      underlay: underlayData,
      usedDots,
      colorCount: usedIdx.size,
    },
  }
}

function triggerDownload(href: string, name: string, revoke = false) {
  const a = document.createElement('a')
  a.href = href
  a.download = name
  a.click()
  if (revoke) setTimeout(() => URL.revokeObjectURL(href), 1000)
}

// ============================================================
// 自動保存（IndexedDB）
// ============================================================

const autosaveStatus  = ref<AutosaveStatus>('idle')
const autosaveSavedAt = ref<number | null>(null)
const autosaveError   = ref('')
const hasSavedRecord  = ref(false)                       // IndexedDB に保存データがあるか
const pendingRestore  = ref<AutosaveRecord | null>(null) // 復元の確認待ちの保存データ

let autosaveReady  = false  // 復元の確認が済むまでは保存しない（前回のデータを上書きしないため）
let autosaveDirty  = false  // 未保存の変更があるか
let autosaveSaving = false  // 保存処理の最中か
let autosaveIdleTimer: ReturnType<typeof setTimeout> | null = null
let autosaveMaxTimer:  ReturnType<typeof setTimeout> | null = null

/** 状態表示用の文字列 */
const autosaveLabel = computed(() => {
  switch (autosaveStatus.value) {
    case 'unavailable': return 'このブラウザでは使えません'
    case 'error':       return autosaveError.value || '保存に失敗しました'
    case 'saving':      return '保存中…'
    case 'pending':     return '保存待ち'
    default:
      return autosaveSavedAt.value ? formatDateTime(autosaveSavedAt.value, true) : '未保存'
  }
})

function formatDateTime(ts: number, timeOnly = false): string {
  return new Date(ts).toLocaleString('ja-JP', timeOnly
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** IndexedDB を開き、1 回の操作を実行して閉じる。書き込みはトランザクション完了まで待つ */
async function withAutosaveStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB unavailable')
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(AUTOSAVE_DB_NAME, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(AUTOSAVE_STORE_NAME) }
    req.onsuccess = () => resolve(req.result)
    req.onerror   = () => reject(req.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx  = db.transaction(AUTOSAVE_STORE_NAME, mode)
      const req = run(tx.objectStore(AUTOSAVE_STORE_NAME))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror    = () => reject(tx.error)
      tx.onabort    = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

function clearAutosaveTimers() {
  if (autosaveIdleTimer !== null) { clearTimeout(autosaveIdleTimer); autosaveIdleTimer = null }
  if (autosaveMaxTimer  !== null) { clearTimeout(autosaveMaxTimer);  autosaveMaxTimer  = null }
}

/** 保存を予約する。止まって 2 秒後、または連続操作でも最初の変更から 10 秒後に保存する */
function scheduleAutosave() {
  if (autosaveIdleTimer !== null) clearTimeout(autosaveIdleTimer)
  autosaveIdleTimer = setTimeout(runScheduledAutosave, AUTOSAVE_IDLE_MS)
  if (autosaveMaxTimer === null) autosaveMaxTimer = setTimeout(runScheduledAutosave, AUTOSAVE_MAX_WAIT_MS)
}

function runScheduledAutosave() {
  clearAutosaveTimers()
  if (!autosaveReady || !autosaveDirty) return
  // 描画中は重くなるので、マウスを離すまで待つ
  if (isDrawing.value) {
    autosaveIdleTimer = setTimeout(runScheduledAutosave, AUTOSAVE_RETRY_MS)
    return
  }
  void saveAutosaveNow()
}

/** 絵が変わったときに呼ぶ */
function markAutosaveDirty() {
  if (!autosaveReady) return
  autosaveDirty = true
  if (!autosaveSaving) autosaveStatus.value = 'pending'
  scheduleAutosave()
}

/** 今すぐ IndexedDB に保存する */
async function saveAutosaveNow() {
  if (autosaveSaving) {
    autosaveDirty = true  // 保存中に変わった分は、終わってから保存し直す
    return
  }
  clearAutosaveTimers()
  autosaveSaving = true
  autosaveDirty  = false
  autosaveStatus.value = 'saving'
  try {
    const record: AutosaveRecord = {
      json: buildProjectJson(true),
      savedAt: Date.now(),
      width: canvasWidth.value,
      height: canvasHeight.value,
    }
    await withAutosaveStore('readwrite', store => store.put(record, AUTOSAVE_KEY))
    autosaveSavedAt.value = record.savedAt
    autosaveStatus.value  = 'saved'
    autosaveError.value   = ''
    hasSavedRecord.value  = true
  } catch (e) {
    autosaveDirty = true
    autosaveStatus.value = 'error'
    autosaveError.value = e instanceof DOMException && e.name === 'QuotaExceededError'
      ? '保存容量が足りません'
      : '保存に失敗しました'
  } finally {
    autosaveSaving = false
    // 保存中に新しい変更があった場合（エラー時は次の変更まで待つ）
    if (autosaveDirty && autosaveStatus.value !== 'error') scheduleAutosave()
  }
}

/** 「今すぐ保存」ボタン */
function saveAutosaveManually() {
  if (!autosaveReady) return
  void saveAutosaveNow()
}

/** 「保存データを削除」ボタン */
async function deleteAutosave() {
  if (!hasSavedRecord.value) return
  if (!window.confirm('ブラウザに保存した作業データを削除します。現在の絵は消えません。よろしいですか？')) return
  try {
    await withAutosaveStore('readwrite', store => store.delete(AUTOSAVE_KEY))
    clearAutosaveTimers()
    autosaveDirty = false
    hasSavedRecord.value  = false
    autosaveSavedAt.value = null
    autosaveError.value   = ''
    autosaveStatus.value  = 'idle'
  } catch {
    autosaveStatus.value = 'error'
    autosaveError.value  = '削除に失敗しました'
  }
}

/** 起動時：保存データがあれば、復元するかどうかの確認を出す */
async function initAutosave() {
  try {
    const record = await withAutosaveStore<AutosaveRecord | undefined>('readonly', store => store.get(AUTOSAVE_KEY))
    if (record && typeof record.json === 'string') {
      hasSavedRecord.value  = true
      autosaveSavedAt.value = record.savedAt
      pendingRestore.value  = record  // 答えが出るまでは自動保存しない
    } else {
      autosaveReady = true
    }
  } catch {
    autosaveStatus.value = 'unavailable'
  }
}

/** 復元バナーの「復元」 */
function restoreAutosave() {
  const record = pendingRestore.value
  if (!record) return
  const result = parseProjectJson(record.json)
  if (!result.ok) {
    autosaveStatus.value = 'error'
    autosaveError.value  = '保存データが壊れているため復元できません'
    return
  }
  applyProject(result.project)  // 履歴に積まれるので Cmd+Z で戻せる
  pendingRestore.value = null
  autosaveReady = true
  autosaveStatus.value = 'saved'
  autosaveError.value  = ''
}

/** 復元バナーの「破棄」 */
async function discardAutosave() {
  try {
    await withAutosaveStore('readwrite', store => store.delete(AUTOSAVE_KEY))
    hasSavedRecord.value  = false
    autosaveSavedAt.value = null
    autosaveStatus.value  = 'idle'
    autosaveError.value   = ''
    pendingRestore.value  = null
    autosaveReady = true
  } catch {
    autosaveStatus.value = 'error'
    autosaveError.value  = '削除に失敗しました'
  }
}

/** タブを閉じる・隠すときに、未保存の変更があれば保存を試みる */
function flushAutosaveOnLeave() {
  if (autosaveReady && autosaveDirty) void saveAutosaveNow()
}

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') flushAutosaveOnLeave()
}

// 絵・キャンバスサイズ・下絵・背景・ファイル名が変わったら保存を予約する
watch(pixels, markAutosaveDirty, { deep: true })
watch(
  [
    canvasWidth, canvasHeight, bgColor, showBgCheck, fileName,
    () => underlay.value.image, () => underlay.value.opacity, () => underlay.value.visible,
  ],
  markAutosaveDirty,
)

/** クリップボードにテキストを書き込む。成功したら true */
async function writeClipboardText(text: string): Promise<boolean> {
  // 通常の方法（https または localhost のときだけ使える）
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch { /* 下の方法を試す */ }
  }
  // 代替の方法（http で開いているときなど）
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
  document.body.appendChild(area)
  area.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
  }
}

async function copyToClipboard(type: 'svgCode' | 'faviconLink') {
  const svgStr = buildSvgString(exportSettings.value.includeSvgOptimize)
  const text = type === 'faviconLink' ? buildFaviconLink(svgStr) : svgStr
  const ok = await writeClipboardText(text)
  const state = ok ? copiedState : copyFailedState
  state.value[type] = true
  setTimeout(() => { state.value[type] = false }, 2000)
}

// ============================================================
// ウォッチャー
// ============================================================

watch([canvasWidth, canvasHeight, zoom], () => {
  nextTick(() => renderAll())
})

watch(() => underlay.value.visible, () => { nextTick(() => renderUnderlay()) })
watch(() => underlay.value.opacity,  () => { nextTick(() => renderUnderlay()) })
watch(showGrid, () => { nextTick(() => renderGrid()) })
watch(zoom, () => {
  nextTick(() => {
    renderAll()
    // ズーム変更後にカーソルプレビューも更新
    if (cursorCell.value) renderCursor(cursorCell.value.x, cursorCell.value.y)
  })
})
watch(showExportPanel, (v) => { if (v) computeFileSizes() })

// 選択範囲変化時にアニメーション制御
watch(hasSelection, (v) => {
  if (v) startMarchingAnts()
  else   stopMarchingAnts()
})

// ============================================================
// 左パネル用ライブファイルサイズ
// ============================================================

interface LiveSizeInfo {
  png:  string
  svg:  string
}

const liveSizes   = ref<LiveSizeInfo>({ png: '—', svg: '—' })
const sizeComputing = ref(false)
let   sizeDebounceTimer: ReturnType<typeof setTimeout> | null = null

async function updateLiveSizes() {
  sizeComputing.value = true
  const canvas = buildExportCanvas('png', 1)
  const pngSize = await canvasToSize(canvas, 'image/png', 1)
  const svgStr  = buildSvgString(true)
  const svgSize = formatBytes(new TextEncoder().encode(svgStr).length)
  liveSizes.value = { png: pngSize, svg: svgSize }
  sizeComputing.value = false
}

function scheduleLiveSizeUpdate() {
  if (sizeDebounceTimer) clearTimeout(sizeDebounceTimer)
  sizeDebounceTimer = setTimeout(() => { updateLiveSizes() }, 500)
}

// ピクセルデータが変わるたびにスケジュール
watch(pixels, scheduleLiveSizeUpdate, { deep: true })

// ============================================================
// ユーティリティ
// ============================================================

function formatBytes(bytes: number): string {
  if (bytes < 1024)        return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function onPresetChange() {
  const p = CANVAS_PRESETS[selectedPresetIndex.value]
  if (p.width !== -1) {
    canvasWidth.value  = p.width
    canvasHeight.value = p.height
  }
}

function onNewPresetChange() {
  const p = CANVAS_PRESETS[newPresetIndex.value]
  if (p.width !== -1) {
    newWidth.value  = p.width
    newHeight.value = p.height
  }
}

// キャンバスサイズ変更ポップオーバー（ツールバー）
const showSizePopover    = ref(false)
const popoverPresetIndex = ref(3)   // 32×32
const popoverCustomW     = ref(32)
const popoverCustomH     = ref(32)

const isPopoverCustomPreset = computed(() => CANVAS_PRESETS[popoverPresetIndex.value]?.width === -1)

function openSizePopover() {
  // 現在のキャンバスサイズに一致するプリセットを初期選択
  const idx = CANVAS_PRESETS.findIndex(
    p => p.width === canvasWidth.value && p.height === canvasHeight.value
  )
  popoverPresetIndex.value = idx !== -1 ? idx : CANVAS_PRESETS.length - 1
  popoverCustomW.value = canvasWidth.value
  popoverCustomH.value = canvasHeight.value
  showSizePopover.value = true
}

function applyCanvasResize() {
  const preset = CANVAS_PRESETS[popoverPresetIndex.value]
  const w = preset.width  === -1 ? popoverCustomW.value  : preset.width
  const h = preset.height === -1 ? popoverCustomH.value : preset.height
  if (w < 1 || h < 1 || w > 4096 || h > 4096) return
  // 描画内容を保持したままサイズだけ変更（範囲外ピクセルは残すが表示されない）
  canvasWidth.value  = w
  canvasHeight.value = h
  const maxDim = Math.max(w, h)
  if (maxDim <= 32)       zoom.value = DEFAULT_ZOOM_SMALL
  else if (maxDim <= 128) zoom.value = DEFAULT_ZOOM_MEDIUM
  else                    zoom.value = DEFAULT_ZOOM_LARGE
  panX.value = 0
  panY.value = 0
  showSizePopover.value = false
  nextTick(() => renderAll())
}

function onPopoverPresetChange() {
  const p = CANVAS_PRESETS[popoverPresetIndex.value]
  if (p.width !== -1) {
    popoverCustomW.value = p.width
    popoverCustomH.value = p.height
  }
}

// ============================================================
// グローバルイベント
// ============================================================

function onWindowMouseUp() {
  endMoveDrag()
  isDrawing.value = false
  isPanning.value = false
}

function onKeyDown(e: KeyboardEvent) {
  const mod = e.ctrlKey || e.metaKey
  if (!mod) return
  // 文字入力欄では、ブラウザ標準の Undo / Redo を使う（貼り付けたSVGの編集など）
  const target = e.target
  if (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && (target.type === 'text' || target.type === 'number'))
  ) return
  if (e.key === 'z' || e.key === 'Z') {
    e.preventDefault()
    if (e.shiftKey) {
      redo()
    } else {
      undo()
    }
  }
  if (e.key === 'y' || e.key === 'Y') {
    e.preventDefault()
    redo()
  }
}

onMounted(() => {
  window.addEventListener('mouseup', onWindowMouseUp)
  window.addEventListener('keydown', onKeyDown)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', flushAutosaveOnLeave)
  initCanvas(32, 32, false)
  void initAutosave()
})
onUnmounted(() => {
  flushAutosaveOnLeave()  // 別のページへ移動するときも保存する
  clearAutosaveTimers()
  window.removeEventListener('mouseup', onWindowMouseUp)
  window.removeEventListener('keydown', onKeyDown)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('pagehide', flushAutosaveOnLeave)
  stopMarchingAnts()
  stopHighlight()
})
</script>

<template>
  <div class="pixel-studio">
    <!-- ========================================================
         ツールバー（上段）
         ======================================================== -->
    <div class="studio-toolbar">
      <div class="toolbar-left">
        <!-- 新規 -->
        <button class="btn-secondary btn-sm" @click="showNewCanvasDialog = true" aria-label="新規キャンバス" data-tooltip="新規キャンバス">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
            <line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/>
          </svg>
          <span class="btn-label">新規</span>
        </button>
        <!-- Undo -->
        <button class="btn-secondary btn-sm icon-only" :disabled="!canUndo" @click="undo" aria-label="元に戻す (Ctrl+Z)" data-tooltip="元に戻す (Ctrl+Z)">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 7v6h6"/><path d="M3 13C5.6 7.6 11.3 4 17 4a9 9 0 0 1 0 18H9"/>
          </svg>
        </button>
        <!-- Redo -->
        <button class="btn-secondary btn-sm icon-only" :disabled="!canRedo" @click="redo" aria-label="やり直す (Ctrl+Y)" data-tooltip="やり直す (Ctrl+Y)">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 7v6h-6"/><path d="M21 13C18.4 7.6 12.7 4 7 4a9 9 0 0 0 0 18h8"/>
          </svg>
        </button>
        <!-- インポート -->
        <button class="btn-secondary btn-sm" @click="showImportPanel = !showImportPanel" aria-label="画像インポート" data-tooltip="画像インポート">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/>
            <line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          <span class="btn-label">インポート</span>
        </button>
        <!-- エクスポート -->
        <button class="btn-secondary btn-sm" @click="showExportPanel = !showExportPanel" aria-label="エクスポート" data-tooltip="エクスポート">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
          <span class="btn-label">エクスポート</span>
        </button>
      </div>
      <div class="toolbar-center">
        <div class="size-popover-anchor">
          <button
            class="canvas-size-btn"
            @click="openSizePopover"
            aria-label="キャンバスサイズを変更"
          >
            {{ canvasWidth }} × {{ canvasHeight }}
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9"/>
            </svg>
          </button>

          <!-- サイズ変更ポップオーバー -->
          <div
            v-if="showSizePopover"
            class="size-popover"
            role="dialog"
            aria-label="キャンバスサイズ変更"
          >
            <p class="size-popover-title">キャンバスサイズ</p>
            <select
              class="form-input size-popover-select"
              v-model.number="popoverPresetIndex"
              @change="onPopoverPresetChange"
            >
              <option v-for="(p, i) in CANVAS_PRESETS" :key="i" :value="i">{{ p.label }}</option>
            </select>
            <div v-if="isPopoverCustomPreset" class="size-popover-custom">
              <input type="number" class="form-input form-input-number" v-model.number="popoverCustomW" min="1" max="4096" aria-label="幅（px）" />
              <span class="size-popover-sep">×</span>
              <input type="number" class="form-input form-input-number" v-model.number="popoverCustomH" min="1" max="4096" aria-label="高さ（px）" />
            </div>
            <div class="size-popover-actions">
              <button class="btn-secondary btn-sm" @click="showSizePopover = false">キャンセル</button>
              <button class="btn-primary btn-sm" @click="applyCanvasResize">適用</button>
            </div>
          </div>

          <!-- ポップオーバー外クリックで閉じる -->
          <div v-if="showSizePopover" class="size-popover-backdrop" @click="showSizePopover = false"></div>
        </div>

      </div>
      <div class="toolbar-right">
        <!-- ファイル名 -->
        <input class="form-input filename-input" v-model="fileName" placeholder="ファイル名" aria-label="ファイル名" />
      </div>
    </div>

    <!-- ========================================================
         メインレイアウト（ツールパネル ＋ キャンバスエリア ＋ 右パネル）
         ======================================================== -->
    <div class="studio-body">

      <!-- ---- 左：ツールパネル ---- -->
      <aside class="tool-panel">
        <!-- キャンバスサイズ -->
        <div class="panel-section">
          <p class="panel-label sp-hidden">キャンバス</p>
          <select
            class="form-input panel-preset-select sp-hidden"
            v-model.number="popoverPresetIndex"
            @change="onPopoverPresetChange"
            aria-label="キャンバスサイズプリセット"
          >
            <option v-for="(p, i) in CANVAS_PRESETS" :key="i" :value="i">{{ p.label }}</option>
          </select>
          <div v-if="isPopoverCustomPreset" class="panel-custom-size sp-hidden">
            <input type="number" class="form-input form-input-number" v-model.number="popoverCustomW" min="1" max="4096" aria-label="幅（px）" />
            <span class="panel-size-sep">×</span>
            <input type="number" class="form-input form-input-number" v-model.number="popoverCustomH" min="1" max="4096" aria-label="高さ（px）" />
          </div>
          <button class="btn-primary btn-sm full-width sp-hidden" style="margin-top: var(--space-2)" @click="applyCanvasResize">適用</button>
          <!-- モバイル用：キャンバスサイズ変更ボタン（アイコンのみ） -->
          <button class="tool-btn sp-only" @click="openSizePopover" aria-label="キャンバスサイズ変更" data-tooltip="キャンバスサイズ変更">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
          </button>
        </div>

        <!-- ツール選択 -->
        <div class="panel-section">
          <p class="panel-label sp-hidden">ツール</p>
          <div class="tool-buttons">
            <button
              v-for="tool in (['pen', 'eraser', 'fill', 'eyedropper', 'select', 'move'] as ToolType[])"
              :key="tool"
              class="tool-btn"
              :class="{ active: activeTool === tool }"
              :aria-label="TOOL_LABELS[tool]"
              :aria-pressed="activeTool === tool"
              :data-tooltip="TOOL_LABELS[tool]"
              @click="activeTool = tool"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path :d="TOOL_ICONS[tool]"/>
              </svg>
            </button>
          </div>
          <!-- 移動ツール使用中のみ：使い方のヒント -->
          <p v-if="activeTool === 'move'" class="hint-text sp-hidden">
            {{ hasSelection ? 'キャンバス上でドラッグすると、選択範囲を動かせます。' : '自動選択ツールで範囲を選んでから、ドラッグして動かします。' }}
          </p>

          <!-- 自動選択ツール使用中のみ：追加／解除モード切り替え -->
          <div v-if="activeTool === 'select'" class="select-mode-toggle" role="group" aria-label="選択モード">
            <button
              class="select-mode-btn"
              :class="{ active: selectMode === 'add' }"
              :aria-pressed="selectMode === 'add'"
              aria-label="選択に追加"
              data-tooltip="選択に追加"
              @click="selectMode = 'add'"
            >＋</button>
            <button
              class="select-mode-btn subtract"
              :class="{ active: selectMode === 'subtract' }"
              :aria-pressed="selectMode === 'subtract'"
              aria-label="選択から除外"
              data-tooltip="選択から除外"
              @click="selectMode = 'subtract'"
            >－</button>
          </div>
        </div>

        <!-- 選択範囲の位置（X・Y で指定して動かす。モバイルでは非表示） -->
        <div v-if="selectionBounds" class="panel-section sp-hidden">
          <p class="panel-label">選択範囲の位置</p>
          <div class="position-fields">
            <label class="position-field">
              <span class="position-axis">X</span>
              <input
                type="number"
                class="form-input position-input"
                :value="selectionBounds.x"
                :min="0"
                :max="canvasWidth - selectionBounds.width"
                step="1"
                aria-label="選択範囲の左端の X 座標"
                @change="onSelectionPositionChange('x', $event)"
              />
            </label>
            <label class="position-field">
              <span class="position-axis">Y</span>
              <input
                type="number"
                class="form-input position-input"
                :value="selectionBounds.y"
                :min="0"
                :max="canvasHeight - selectionBounds.height"
                step="1"
                aria-label="選択範囲の上端の Y 座標"
                @change="onSelectionPositionChange('y', $event)"
              />
            </label>
          </div>
          <p class="hint-text">範囲の左上の位置です。大きさ: {{ selectionBounds.width }} × {{ selectionBounds.height }}。キャンバスの外には出せません。</p>
        </div>

        <!-- カラー -->
        <div class="panel-section">
          <!-- 選択中バッジ＋解除ボタン -->
          <div v-if="hasSelection" class="selection-status sp-hidden">
            <span class="selection-badge">
              <span class="selection-badge-dot" aria-hidden="true"></span>
              {{ selectionSet.size }} px 選択中
            </span>
            <button class="selection-clear-btn" @click="clearSelectionWithHistory" aria-label="選択解除" data-tooltip="選択解除">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>
          <!-- 選択中バッジ（モバイル） -->
          <button v-if="hasSelection" class="tool-btn sp-only active" @click="clearSelectionWithHistory" aria-label="選択解除" data-tooltip="選択解除" style="color: var(--color-primary-light)">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
          </button>
          <p class="panel-label sp-hidden">カラー</p>
          <div class="color-row">
            <input
              type="color"
              class="color-picker"
              v-model="penColor"
              aria-label="描画色を選択"
            />
            <span class="color-hex sp-hidden">{{ penColor }}</span>
          </div>
        </div>

        <!-- 太さ -->
        <div class="panel-section">
          <p class="panel-label sp-hidden">太さ</p>
          <div class="brush-size-row sp-hidden">
            <input
              type="range"
              class="opacity-slider"
              v-model.number="brushSize"
              min="1" max="10" step="1"
              aria-label="ブラシサイズ"
            />
            <span class="brush-size-value">{{ brushSize }}</span>
          </div>
          <div class="brush-preview sp-hidden" aria-hidden="true">
            <div
              class="brush-preview-dot"
              :style="{
                width:  Math.min(brushSize * 6, 60) + 'px',
                height: Math.min(brushSize * 6, 60) + 'px',
              }"
            ></div>
          </div>
          <!-- モバイル用：太さ数値 -->
          <div class="sp-only brush-size-sp">{{ brushSize }}</div>
          <input type="range" class="sp-only opacity-slider" v-model.number="brushSize" min="1" max="10" step="1" aria-label="ブラシサイズ" />
        </div>

        <!-- ズーム -->
        <div class="panel-section">
          <p class="panel-label sp-hidden">ズーム</p>
          <div class="zoom-controls">
            <button class="tool-btn" @click="zoomOut" :disabled="zoom <= MIN_ZOOM" aria-label="縮小" data-tooltip="縮小">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
            </button>
            <span class="zoom-label sp-hidden">{{ zoom }}x</span>
            <button class="tool-btn" @click="zoomIn"  :disabled="zoom >= MAX_ZOOM" aria-label="拡大" data-tooltip="拡大">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
            </button>
          </div>
          <button class="btn-secondary btn-sm full-width sp-hidden" @click="resetView" style="margin-top: var(--space-2)">リセット</button>
        </div>

        <!-- グリッド -->
        <div class="panel-section">
          <p class="panel-label sp-hidden">表示</p>
          <label class="toggle-row sp-hidden">
            <input type="checkbox" class="form-checkbox" v-model="showGrid" />
            <span>グリッド</span>
          </label>
          <label class="toggle-row sp-hidden" style="margin-top: var(--space-2)">
            <input type="checkbox" class="form-checkbox" v-model="showBgCheck" />
            <span>透過チェッカー</span>
          </label>
          <!-- モバイル用：グリッドトグルアイコン -->
          <button class="tool-btn sp-only" :class="{ active: showGrid }" @click="showGrid = !showGrid" aria-label="グリッド表示切替" data-tooltip="グリッド">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
          </button>
        </div>

        <!-- 色検索（モバイルでは非表示） -->
        <div class="panel-section sp-hidden">
          <p class="panel-label">色検索</p>

          <!-- 使用中の色一覧：クリックで点滅 ON/OFF -->
          <div v-if="usedColors.length > 0" class="swatch-grid" role="group" aria-label="使用中の色">
            <button
              v-for="u in usedColors"
              :key="u.color"
              class="swatch"
              :class="{ active: highlightColors.has(u.color) }"
              :style="{ backgroundColor: u.color }"
              :aria-label="`${u.color} を点滅（${u.count}ドット）`"
              :aria-pressed="highlightColors.has(u.color)"
              @click="toggleHighlightColor(u.color)"
              @mouseenter="hoverSwatch = u"
              @mouseleave="hoverSwatch = null"
            ></button>
          </div>
          <p v-else class="swatch-empty">使用中の色はありません</p>
          <p class="swatch-hover">
            <template v-if="hoverSwatch">{{ hoverSwatch.color }} · {{ hoverSwatch.count.toLocaleString() }}px</template>
            <template v-else-if="usedColorOverflow > 0">上位{{ USED_COLORS_LIMIT }}色を表示（ほか{{ usedColorOverflow }}色）</template>
            <template v-else>&nbsp;</template>
          </p>

          <!-- 任意の色を指定 -->
          <div class="search-color-row">
            <input
              type="color"
              class="color-picker search-color-picker"
              v-model="searchColor"
              @input="onSearchColorPicked"
              aria-label="検索する色を選択"
            />
            <input
              type="text"
              class="form-input search-color-text"
              v-model="searchColorText"
              maxlength="7"
              placeholder="#rrggbb"
              spellcheck="false"
              aria-label="検索する色コード"
              @keydown.enter="addSearchColor"
            />
          </div>
          <button class="btn-secondary btn-sm full-width" style="margin-top: var(--space-2)" @click="addSearchColor">この色を点滅</button>

          <!-- 指定中の色 -->
          <ul v-if="highlightColors.size > 0" class="highlight-list">
            <li v-for="c in highlightColors" :key="c" class="highlight-item">
              <span class="highlight-chip" :style="{ backgroundColor: c }" aria-hidden="true"></span>
              <span class="highlight-hex">{{ c }}</span>
              <span class="highlight-count">{{ (colorCountMap.get(c) ?? 0) > 0 ? (colorCountMap.get(c) ?? 0).toLocaleString() + 'px' : 'なし' }}</span>
              <button class="highlight-remove" @click="removeHighlightColor(c)" :aria-label="`${c} の点滅を止める`">
                <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </li>
          </ul>
          <div v-if="highlightColors.size > 0" class="highlight-actions">
            <button class="btn-primary btn-sm full-width" :disabled="highlightCells.length === 0" @click="selectHighlightedCells">点滅中のマスを範囲指定</button>
            <button class="btn-secondary btn-sm full-width" @click="addSimilarColors">似た色もまとめて点滅</button>
            <button class="btn-secondary btn-sm full-width" @click="clearHighlightColors">点滅をすべて止める</button>
          </div>
        </div>

        <!-- 下絵レイヤー -->
        <div class="panel-section" v-if="underlay.image">
          <p class="panel-label">下絵レイヤー</p>
          <label class="toggle-row">
            <input type="checkbox" class="form-checkbox" v-model="underlay.visible" />
            <span>表示</span>
          </label>
          <label class="form-label" style="margin-top: var(--space-2); font-size: 0.75rem;">不透明度</label>
          <input
            type="range"
            class="opacity-slider"
            v-model.number="underlay.opacity"
            min="0" max="1" step="0.05"
            aria-label="下絵不透明度"
          />
          <span class="opacity-value">{{ Math.round(underlay.opacity * 100) }}%</span>
        </div>

      </aside>

      <!-- ---- 中央：情報バー＋キャンバスエリア ---- -->
      <div class="canvas-column">
      <!-- ドット情報バー（キャンバスの上・右寄せ固定。絵とは重ならない） -->
      <div class="canvas-info-bar" aria-label="ドット情報">
        <span class="info-item"><span class="info-key">総</span><strong>{{ totalDots.toLocaleString() }}</strong></span>
        <span class="info-item"><span class="info-key">使用</span><strong>{{ usedDots.toLocaleString() }}</strong></span>
        <span class="info-item"><span class="info-key">透明</span><strong>{{ transDots.toLocaleString() }}</strong></span>
        <span class="info-item"><span class="info-key">色数</span><strong>{{ colorCount }}</strong></span>
        <span class="info-sep" aria-hidden="true"></span>
        <span class="info-item" :class="{ 'info-computing': sizeComputing }"><span class="info-key">PNG</span><strong>{{ liveSizes.png }}</strong></span>
        <span class="info-item" :class="{ 'info-computing': sizeComputing }"><span class="info-key">SVG</span><strong>{{ liveSizes.svg }}</strong></span>
        <span class="info-sep" aria-hidden="true"></span>
        <span class="info-item" :class="{ 'info-error': autosaveStatus === 'error' || autosaveStatus === 'unavailable' }" aria-live="polite">
          <span class="info-key">自動保存</span><strong>{{ autosaveLabel }}</strong>
        </span>
        <button
          class="info-btn"
          :disabled="!!pendingRestore || autosaveStatus === 'unavailable' || autosaveStatus === 'saving'"
          @click="saveAutosaveManually"
        >今すぐ保存</button>
        <button
          class="info-btn danger"
          :disabled="!hasSavedRecord || autosaveStatus === 'saving'"
          @click="deleteAutosave"
        >保存データを削除</button>
      </div>

      <!-- 前回の作業の復元確認 -->
      <div v-if="pendingRestore" class="restore-banner" role="alert">
        <span class="restore-banner-text">
          前回の作業が自動保存されています（{{ formatDateTime(pendingRestore.savedAt) }} ・ {{ pendingRestore.width }} × {{ pendingRestore.height }}）。復元しますか？
          <small>答えるまでは、自動保存は止まっています。</small>
        </span>
        <span class="restore-banner-actions">
          <button class="btn-primary btn-sm" @click="restoreAutosave">復元</button>
          <button class="btn-secondary btn-sm" @click="discardAutosave">破棄</button>
        </span>
      </div>
      <div
        class="canvas-area"
        ref="canvasContainerRef"
        @wheel.prevent="onCanvasWheel"
      >
        <div
          class="canvas-viewport"
          :style="{ transform: `translate(${panX}px, ${panY}px)` }"
        >
          <!-- 透過チェッカーボード背景 -->
          <div
            v-if="showBgCheck"
            class="canvas-checker"
            :style="{ width: canvasPixelWidth + 'px', height: canvasPixelHeight + 'px' }"
            aria-hidden="true"
          ></div>
          <div v-else
            class="canvas-solid-bg"
            :style="{ width: canvasPixelWidth + 'px', height: canvasPixelHeight + 'px', background: bgColor }"
            aria-hidden="true"
          ></div>

          <!-- 下絵レイヤー -->
          <canvas
            ref="underlayCanvasRef"
            class="canvas-layer"
            style="z-index:1"
            :width="canvasPixelWidth"
            :height="canvasPixelHeight"
            aria-hidden="true"
          ></canvas>

          <!-- メインピクセルレイヤー -->
          <canvas
            ref="mainCanvasRef"
            class="canvas-layer"
            style="z-index:2"
            :width="canvasPixelWidth"
            :height="canvasPixelHeight"
            aria-hidden="true"
          ></canvas>

          <!-- 色検索の点滅ハイライトレイヤー（グリッド線の下） -->
          <canvas
            ref="highlightCanvasRef"
            class="canvas-layer"
            style="z-index:3"
            :width="canvasPixelWidth"
            :height="canvasPixelHeight"
            aria-hidden="true"
          ></canvas>

          <!-- グリッドレイヤー -->
          <canvas
            ref="gridCanvasRef"
            class="canvas-layer"
            style="z-index:3"
            :width="canvasPixelWidth"
            :height="canvasPixelHeight"
            aria-hidden="true"
          ></canvas>

          <!-- 選択範囲レイヤー（マーチングアンツ） -->
          <canvas
            ref="selectionCanvasRef"
            class="canvas-layer"
            style="z-index:4"
            :width="canvasPixelWidth"
            :height="canvasPixelHeight"
            aria-hidden="true"
          ></canvas>

          <!-- カーソルプレビュー＋イベント受付レイヤー（最前面） -->
          <canvas
            ref="cursorCanvasRef"
            class="canvas-layer canvas-interactive"
            :width="canvasPixelWidth"
            :height="canvasPixelHeight"
            :style="{ zIndex: 5, cursor: activeTool === 'move' ? (hasSelection ? 'move' : 'not-allowed') : activeTool === 'eyedropper' ? 'crosshair' : activeTool === 'fill' ? 'cell' : isPanning ? 'grabbing' : 'crosshair' }"
            role="img"
            aria-label="ドット絵キャンバス"
            @mousedown="onCanvasMouseDown"
            @mousemove="onCanvasMouseMove"
            @mouseup="onCanvasMouseUp"
            @mouseleave="onCanvasMouseLeave"
            @contextmenu.prevent
          ></canvas>
        </div>
      </div>
      </div><!-- /canvas-column -->

    </div><!-- /studio-body -->

    <!-- ========================================================
         新規キャンバスダイアログ
         ======================================================== -->
    <div v-if="showNewCanvasDialog" class="dialog-overlay" @click.self="showNewCanvasDialog = false" role="dialog" aria-modal="true" aria-label="新規キャンバス">
      <div class="dialog-box">
        <div class="dialog-header">
          <h2 class="dialog-title">新規キャンバス</h2>
          <button class="dialog-close" @click="showNewCanvasDialog = false" aria-label="閉じる">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div class="dialog-body">
          <label class="form-label">サイズプリセット</label>
          <select class="form-input" v-model.number="newPresetIndex" @change="onNewPresetChange">
            <option v-for="(p, i) in CANVAS_PRESETS" :key="i" :value="i">{{ p.label }}</option>
          </select>
          <div v-if="isNewCustomPreset" class="custom-size-row" style="margin-top: var(--space-3)">
            <label class="form-label">幅</label>
            <div class="size-input-group">
              <input type="number" class="form-input form-input-number" v-model.number="newCustomWidth" min="1" max="4096" aria-label="幅（px）" /> px
              <span style="margin: 0 var(--space-2)">×</span>
              <input type="number" class="form-input form-input-number" v-model.number="newCustomHeight" min="1" max="4096" aria-label="高さ（px）" /> px
            </div>
          </div>
          <p class="dialog-note">現在の描画内容はクリアされます。</p>
        </div>
        <div class="dialog-footer">
          <button class="btn-secondary" @click="showNewCanvasDialog = false">キャンセル</button>
          <button class="btn-primary" @click="createNewCanvas">作成</button>
        </div>
      </div>
    </div>

    <!-- ========================================================
         インポートパネル
         ======================================================== -->
    <div v-if="showImportPanel" class="side-panel-overlay" @click.self="showImportPanel = false">
      <div class="side-panel">
        <div class="side-panel-header">
          <h2 class="side-panel-title">画像インポート</h2>
          <button class="dialog-close" @click="showImportPanel = false" aria-label="閉じる">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div class="side-panel-body">
          <p class="panel-notice" role="note">
            <strong>作業の続きから再開するとき</strong>
            エクスポートで保存したJSON（作業ファイル）を選ぶと、保存したときの状態にそのまま戻せます。
          </p>

          <!-- ファイル選択 -->
          <div
            class="drop-zone"
            @dragover.prevent
            @drop="onImportDrop"
            @click="importFileInput?.click()"
            role="button"
            tabindex="0"
            aria-label="画像ファイルまたは作業ファイル（JSON）を選択またはドロップ"
            @keydown.enter="importFileInput?.click()"
          >
            <input ref="importFileInput" type="file" accept=".json,application/json,.svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp" @change="onImportFileChange" class="file-input-hidden" aria-hidden="true" tabindex="-1" />
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/>
              <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            <span>クリックまたはドロップ（SVG / PNG / JPEG / WebP / JSON）</span>
          </div>

          <!-- SVG コード・パスの貼り付け -->
          <label class="form-label" for="import-svg-text" style="margin-top: var(--space-4)">SVGコード・パスを貼り付け</label>
          <textarea
            id="import-svg-text"
            class="form-input import-svg-textarea"
            v-model="importSvgText"
            rows="4"
            spellcheck="false"
            autocomplete="off"
            placeholder="例: &lt;svg ...&gt;...&lt;/svg&gt; / &lt;path d=&quot;M2 2 L10 10&quot;/&gt; / M2 2 L10 10"
          ></textarea>
          <button class="btn-secondary btn-sm" style="margin-top: var(--space-2)" :disabled="!importSvgText.trim()" @click="loadSvgFromText">貼り付けた内容を読み込む</button>
          <p class="hint-text">SVGコード全体、&lt;path&gt; などのタグ、パスの d 値のどれでも読み込めます。読み込んだあとは、画像ファイルと同じ手順でドット絵に変換するか、下絵に配置できます。</p>

          <p v-if="importError" class="panel-error" role="alert">{{ importError }}</p>

          <!-- 作業ファイル（JSON）の内容確認 -->
          <div v-if="importProject" class="filesize-section" style="margin-top: var(--space-4)">
            <p class="panel-label">作業ファイル: {{ importProject.name }}</p>
            <div class="filesize-row"><span>キャンバスサイズ</span><strong>{{ importProject.width }} × {{ importProject.height }}</strong></div>
            <div class="filesize-row"><span>使用ドット数</span><strong>{{ importProject.usedDots.toLocaleString() }}</strong></div>
            <div class="filesize-row"><span>使用色数</span><strong>{{ importProject.colorCount }} 色</strong></div>
            <div class="filesize-row"><span>下絵</span><strong>{{ importProject.underlay ? 'あり' : 'なし' }}</strong></div>
          </div>
          <p v-if="importProject" class="panel-warning" role="note">
            適用すると、現在の絵がこの作業ファイルの内容に置き換わります。Ctrl / Cmd + Z で元に戻せます。
          </p>

          <div v-if="importImageSrc" class="import-preview-wrap">
            <img :src="importImageSrc" class="import-preview-img" alt="インポートプレビュー" />
            <p class="import-natural-size">元のサイズ: {{ importNaturalW }} × {{ importNaturalH }} px</p>
          </div>

          <div v-if="importImageEl">
            <!-- インポートモード -->
            <label class="form-label" style="margin-top: var(--space-4)">インポート方法</label>
            <div class="radio-group">
              <label class="radio-label">
                <input type="radio" v-model="importSettings.mode" value="convert" /> ドット絵に変換
              </label>
              <label class="radio-label">
                <input type="radio" v-model="importSettings.mode" value="underlay" /> 下絵として配置
              </label>
            </div>

            <template v-if="importSettings.mode === 'convert'">
              <!-- フィットモード -->
              <label class="form-label" style="margin-top: var(--space-4)">フィット方法</label>
              <div class="radio-group">
                <label class="radio-label"><input type="radio" v-model="importSettings.fitMode" value="contain" /> 縦横比を維持して収める</label>
                <label class="radio-label"><input type="radio" v-model="importSettings.fitMode" value="stretch" /> 指定サイズに合わせて変形</label>
                <label class="radio-label"><input type="radio" v-model="importSettings.fitMode" value="crop" /> 指定サイズに合わせて切り抜く</label>
              </div>

              <!-- 変換サイズ -->
              <label class="form-label" style="margin-top: var(--space-4)">変換サイズ</label>
              <select class="form-input" v-model.number="importPresetIndex">
                <option v-for="(p, i) in CANVAS_PRESETS" :key="i" :value="i">{{ p.label }}</option>
              </select>
              <div v-if="isImportCustomPreset" class="size-input-group" style="margin-top: var(--space-3)">
                <input type="number" class="form-input form-input-number" v-model.number="importCustomW" @change="onImportAspectChange" min="1" max="4096" aria-label="幅（px）" /> px
                <span style="margin: 0 var(--space-2)">×</span>
                <input type="number" class="form-input form-input-number" v-model.number="importCustomH" min="1" max="4096" aria-label="高さ（px）" /> px
              </div>
              <label class="toggle-row" style="margin-top: var(--space-3)">
                <input type="checkbox" class="form-checkbox" v-model="importSettings.keepAspect" />
                <span>縦横比を維持</span>
              </label>
              <label class="toggle-row" style="margin-top: var(--space-2)">
                <input type="checkbox" class="form-checkbox" v-model="importSettings.preserveTransparency" />
                <span>透明部分を維持（alpha &lt; 128 は透明に）</span>
              </label>
            </template>
          </div>
        </div>
        <div class="side-panel-footer">
          <button class="btn-secondary" @click="showImportPanel = false">キャンセル</button>
          <button class="btn-primary" :disabled="!importImageEl && !importProject" @click="applyImport">適用</button>
        </div>
      </div>
    </div>

    <!-- ========================================================
         エクスポートパネル
         ======================================================== -->
    <div v-if="showExportPanel" class="side-panel-overlay" @click.self="showExportPanel = false">
      <div class="side-panel">
        <div class="side-panel-header">
          <h2 class="side-panel-title">エクスポート</h2>
          <button class="dialog-close" @click="showExportPanel = false" aria-label="閉じる">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div class="side-panel-body">
          <p class="panel-notice" role="note">
            <strong>作業を一時中断するときは、JSON形式でエクスポートしてください</strong>
            PNGなどの画像で書き出すと、読み込み直したときに色が変換されて、元の状態に戻らないことがあります。JSONなら、インポートからそのまま続きを再開できます。
          </p>

          <!-- 出力形式 -->
          <label class="form-label">出力形式</label>
          <div class="format-tabs">
            <button
              v-for="fmt in (['json', 'png', 'jpeg', 'webp', 'svg'] as ExportFormat[])"
              :key="fmt"
              class="format-tab"
              :class="{ active: exportSettings.format === fmt }"
              @click="exportSettings.format = fmt; computeFileSizes()"
            >{{ EXPORT_FORMAT_LABEL[fmt] }}</button>
          </div>

          <!-- ファイル名 -->
          <label class="form-label" for="export-filename" style="margin-top: var(--space-4)">ファイル名</label>
          <div class="filename-row">
            <input
              id="export-filename"
              class="form-input"
              v-model="fileName"
              maxlength="100"
              placeholder="pixel-art"
              autocomplete="off"
              spellcheck="false"
            />
            <span class="filename-ext">.{{ exportExt }}</span>
          </div>
          <p v-if="safeFileName !== fileName" class="hint-text">
            保存されるファイル名: {{ safeFileName }}.{{ exportExt }}（使えない文字は取り除きます）
          </p>

          <!-- JSON のオプション -->
          <template v-if="exportSettings.format === 'json'">
            <label v-if="underlay.image" class="toggle-row" style="margin-top: var(--space-4)">
              <input type="checkbox" class="form-checkbox" v-model="exportSettings.includeUnderlay" @change="computeFileSizes()" />
              <span>下絵画像を含める（ファイルが大きくなります）</span>
            </label>
            <p class="hint-text">
              保存されるもの: ドット・キャンバスサイズ・背景設定。保存されないもの: Undo履歴・選択範囲・色の点滅指定。
            </p>
          </template>

          <!-- スケール（ラスター形式のみ） -->
          <template v-if="exportSettings.format !== 'svg' && exportSettings.format !== 'json'">
            <label class="form-label" style="margin-top: var(--space-4)">出力スケール</label>
            <div class="size-input-group">
              <select class="form-input" v-model.number="exportSettings.scale" @change="computeFileSizes()" style="max-width: 120px">
                <option :value="1">1x ({{ canvasWidth }}×{{ canvasHeight }})</option>
                <option :value="2">2x ({{ canvasWidth*2 }}×{{ canvasHeight*2 }})</option>
                <option :value="4">4x ({{ canvasWidth*4 }}×{{ canvasHeight*4 }})</option>
                <option :value="8">8x ({{ canvasWidth*8 }}×{{ canvasHeight*8 }})</option>
                <option :value="16">16x ({{ canvasWidth*16 }}×{{ canvasHeight*16 }})</option>
              </select>
            </div>
          </template>

          <!-- JPEG/WebP クオリティ -->
          <template v-if="exportSettings.format === 'jpeg' || exportSettings.format === 'webp'">
            <label class="form-label" style="margin-top: var(--space-4)">品質</label>
            <div class="quality-row">
              <input type="range" class="opacity-slider" v-model.number="exportSettings.quality" min="0.1" max="1" step="0.01" @change="computeFileSizes()" aria-label="品質" />
              <span class="opacity-value">{{ Math.round(exportSettings.quality * 100) }}%</span>
            </div>
          </template>

          <!-- 背景色（画像として書き出す形式のみ） -->
          <template v-if="exportSettings.format !== 'json'">
            <label class="form-label" style="margin-top: var(--space-4)">背景設定</label>
            <label class="toggle-row" v-if="exportSettings.format !== 'jpeg'">
              <input type="checkbox" class="form-checkbox" v-model="exportSettings.transparent" @change="computeFileSizes()" />
              <span>透過（JPEG 除く）</span>
            </label>
            <div class="color-row" style="margin-top: var(--space-2)">
              <input type="color" class="color-picker" v-model="exportSettings.bgColor" @change="computeFileSizes()" aria-label="背景色" />
              <span class="color-hex">背景色: {{ exportSettings.bgColor }}</span>
            </div>
          </template>

          <!-- SVG最適化 -->
          <template v-if="exportSettings.format === 'svg'">
            <label class="toggle-row" style="margin-top: var(--space-4)">
              <input type="checkbox" class="form-checkbox" v-model="exportSettings.includeSvgOptimize" @change="computeFileSizes()" />
              <span>Pathを最適化（同色の連続ピクセルを結合）</span>
            </label>
            <label class="toggle-row" style="margin-top: var(--space-2)">
              <input type="checkbox" class="form-checkbox" v-model="exportSettings.mergeSvgPaths" :disabled="!exportSettings.includeSvgOptimize" @change="computeFileSizes()" />
              <span>同色の矩形を色ごとに1つのパスへ統合</span>
            </label>
          </template>

          <!-- ファイルサイズ一覧 -->
          <div class="filesize-section" style="margin-top: var(--space-5)">
            <p class="panel-label">ファイルサイズ</p>
            <div class="filesize-row"><span>JSON（作業ファイル）</span><strong>{{ fileSizes.json || '—' }}</strong></div>
            <div class="filesize-row"><span>PNG</span><strong>{{ fileSizes.png || '—' }}</strong></div>
            <div class="filesize-row"><span>JPEG</span><strong>{{ fileSizes.jpeg || '—' }}</strong></div>
            <div class="filesize-row"><span>WebP</span><strong>{{ fileSizes.webp || '—' }}</strong></div>
            <div class="filesize-row"><span>SVG ファイル</span><strong>{{ fileSizes.svg || '—' }}</strong></div>
            <div class="filesize-row"><span>SVGコード</span><strong>{{ fileSizes.svgCode || '—' }}</strong></div>
            <div class="filesize-row"><span>ファビコンタグ</span><strong>{{ fileSizes.faviconLink || '—' }}</strong></div>
          </div>

          <!-- SVGコピー・ファビコン -->
          <div v-if="exportSettings.format === 'svg'" class="svg-actions" style="margin-top: var(--space-4)">
            <button class="btn-secondary btn-sm" @click="copyToClipboard('svgCode')">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
              </svg>
              {{ copiedState['svgCode'] ? 'コピーしました' : copyFailedState['svgCode'] ? 'コピーできませんでした' : 'SVGコードをコピー' }}
            </button>
            <button class="btn-secondary btn-sm" @click="copyToClipboard('faviconLink')">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
              </svg>
              {{ copiedState['faviconLink'] ? 'コピーしました' : copyFailedState['faviconLink'] ? 'コピーできませんでした' : 'ファビコンタグをコピー' }}
            </button>
          </div>
        </div>
        <div class="side-panel-footer">
          <button class="btn-secondary" @click="showExportPanel = false">閉じる</button>
          <button class="btn-primary" @click="downloadExport">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            ダウンロード
          </button>
        </div>
      </div>
    </div>

  </div><!-- /pixel-studio -->
</template>

<style lang="scss" scoped>
/* ============================================================
   ページ全体レイアウト
   ============================================================ */
.pixel-studio {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  background-color: var(--color-bg);
}

/* ============================================================
   ツールバー（上段）
   ============================================================ */
.studio-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-4);
  background-color: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
  flex-shrink: 0;
  flex-wrap: wrap;

  @media (max-width: 768px) {
    padding: var(--space-2) var(--space-3);
    gap: var(--space-2);
  }
}

.toolbar-left,
.toolbar-right {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.toolbar-center {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.toolbar-status {
  display: flex;
  align-items: center;
  gap: var(--space-2);

  @media (max-width: 768px) {
    display: none;
  }
}

.status-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.75rem;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
  position: relative;

  &[data-tooltip]::after {
    font-size: 0.7rem;
  }
}

.status-sep {
  color: var(--color-border);
  font-size: 0.75rem;
}

.status-computing {
  opacity: 0.4;
}

.canvas-size-badge {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-text-muted);
  letter-spacing: 0.03em;
}

/* ============================================================
   キャンバスサイズボタン＋ポップオーバー
   ============================================================ */
.size-popover-anchor {
  position: relative;
}

.canvas-size-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-3);
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.03em;
  color: var(--color-text-secondary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: background-color var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);

  &:hover {
    background-color: var(--color-elevated);
    border-color: var(--color-border);
    color: var(--color-text-primary);
  }
}

.size-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 250;
  width: 200px;
  background-color: var(--color-panel);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: var(--space-3) var(--space-4);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.size-popover-title {
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--color-text-muted);
}

.size-popover-select {
  font-size: 0.8125rem;
  padding: var(--space-1) var(--space-2);
}

.size-popover-custom {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 0.8125rem;
  color: var(--color-text-secondary);

  .form-input-number {
    width: 60px;
    padding: var(--space-1) var(--space-2);
    font-size: 0.8125rem;
    text-align: center;
  }
}

.size-popover-sep {
  color: var(--color-text-muted);
}

.size-popover-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}

.size-popover-backdrop {
  position: fixed;
  inset: 0;
  z-index: 249;
}

/* ============================================================
   左パネル キャンバスセクション
   ============================================================ */
.panel-preset-select {
  font-size: 0.75rem;
  padding: var(--space-1) var(--space-2);
  width: 100%;
}

.panel-custom-size {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: var(--space-2);
  font-size: 0.75rem;

  .form-input-number {
    width: 52px;
    padding: var(--space-1) 4px;
    font-size: 0.75rem;
    text-align: center;
  }
}

.panel-size-sep {
  color: var(--color-text-muted);
  flex-shrink: 0;
}

.filename-input {
  width: 140px;
  padding: var(--space-1) var(--space-2);
  font-size: 0.8125rem;

  @media (max-width: 768px) {
    width: 110px;
  }
}

.btn-sm {
  padding: var(--space-1) var(--space-3);
  font-size: 0.8125rem;
}

/* アイコンのみ（ラベルなし）ツールバーボタン */
.icon-only {
  padding: var(--space-1) var(--space-2);
}

/* ============================================================
   即時ツールチップ（遅延ゼロ・CSS only）
   data-tooltip 属性を持つ要素に付与
   ============================================================ */
[data-tooltip] {
  position: relative;

  &::after {
    content: attr(data-tooltip);
    position: absolute;
    bottom: calc(100% + 6px);
    left: 50%;
    transform: translateX(-50%);
    /* 画面端クランプ：left が負にならないよう最小 0 に制限 */
    max-width: 240px;
    white-space: nowrap;
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--color-text-primary);
    background-color: var(--color-elevated);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    padding: 3px var(--space-2);
    pointer-events: none;
    opacity: 0;
    transition: opacity 0s;
    z-index: 400;
  }

  &:hover::after {
    opacity: 1;
  }

  &:disabled::after {
    display: none;
  }
}

/* ツールバー左端の要素：ツールチップを左揃えに */
.toolbar-left [data-tooltip]::after {
  left: 0;
  transform: none;
}

/* ツールバー右端の要素：ツールチップを右揃えに */
.toolbar-right [data-tooltip]::after {
  left: auto;
  right: 0;
  transform: none;
}

/* ツールバー中央のステータス items：ツールチップを下向きに出す */
.toolbar-center .status-item[data-tooltip]::after {
  bottom: auto;
  top: calc(100% + 6px);
  left: 50%;
  transform: translateX(-50%);
}

/* 左パネル内：ツールチップを上方向に出す */
.tool-panel [data-tooltip]::after {
  left: 50%;
  transform: translateX(-50%);
  bottom: calc(100% + 6px);
  top: auto;
  right: auto;
}

/* ============================================================
   メインレイアウト
   ============================================================ */
.studio-body {
  display: flex;
  flex: 1;
  overflow: hidden;
}

/* ============================================================
   左ツールパネル
   ============================================================ */
.tool-panel {
  width: 160px;
  flex-shrink: 0;
  background-color: var(--color-surface);
  border-right: 1px solid var(--color-border);
  overflow-y: auto;
  padding: var(--space-3) var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);

  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;

  @media (max-width: 768px) {
    width: 48px;
  }
}

.panel-section {
  padding: var(--space-2) var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-border);

  &:last-child {
    border-bottom: none;
  }
}

.panel-label {
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--color-text-muted);
  margin-bottom: var(--space-2);
}

.tool-buttons {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-1);
}

.tool-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  background: var(--color-elevated);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: background-color var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);

  &:hover:not(:disabled) {
    background-color: var(--color-panel);
    border-color: var(--color-primary);
    color: var(--color-primary-light);
  }

  &.active {
    background-color: rgba(88, 166, 255, 0.15);
    border-color: var(--color-primary);
    color: var(--color-primary-light);
  }

  &:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
}

.color-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.color-picker {
  width: 36px;
  height: 36px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-elevated);
  cursor: pointer;
  flex-shrink: 0;
}

.color-hex {
  font-size: 0.75rem;
  color: var(--color-text-secondary);
  font-family: 'SFMono-Regular', 'Consolas', monospace;
}

.zoom-controls {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.zoom-label {
  font-size: 0.8125rem;
  color: var(--color-text-primary);
  min-width: 32px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.full-width {
  width: 100%;
  justify-content: center;
}

.toggle-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.8125rem;
  color: var(--color-text-secondary);
  cursor: pointer;
  user-select: none;
}

.opacity-slider {
  width: 100%;
  accent-color: var(--color-primary);
}

.opacity-value {
  font-size: 0.75rem;
  color: var(--color-text-muted);
}

/* ============================================================
   ブラシサイズ
   ============================================================ */
.brush-size-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.brush-size-value {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-text-primary);
  min-width: 16px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.brush-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 64px;
  margin-top: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-elevated);
}

.select-mode-toggle {
  display: flex;
  gap: var(--space-1);
  margin-top: var(--space-2);
}

.position-fields {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.position-field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.position-axis {
  width: 12px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--color-text-muted);
}

.position-input {
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
}

.select-mode-btn {
  flex: 1;
  height: 28px;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1;
  color: var(--color-text-secondary);
  background: var(--color-elevated);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: background-color var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);

  &:hover {
    border-color: var(--color-primary);
    color: var(--color-primary-light);
  }

  &.active {
    background-color: rgba(88, 166, 255, 0.15);
    border-color: var(--color-primary);
    color: var(--color-primary-light);
  }

  &.subtract.active {
    background-color: rgba(248, 81, 73, 0.15);
    border-color: var(--color-error);
    color: var(--color-error);
  }
}

@media (max-width: 768px) {
  .select-mode-toggle {
    flex-direction: column;
    align-items: center;
  }

  .select-mode-btn {
    flex: none;
    width: 32px;
  }
}

/* ============================================================
   色検索
   ============================================================ */
.swatch-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(18px, 1fr));
  gap: 3px;
  max-height: 132px;
  overflow-y: auto;
  padding: 2px;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
}

.swatch {
  aspect-ratio: 1;
  width: 100%;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 2px;
  cursor: pointer;

  &:hover {
    border-color: var(--color-text-primary);
  }

  &.active {
    outline: 2px solid var(--color-primary);
    outline-offset: 1px;
  }
}

.swatch-empty,
.swatch-hover {
  font-size: 0.6875rem;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

.swatch-hover {
  min-height: 1.4em;
  margin-top: var(--space-1);
}

.search-color-row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-top: var(--space-2);
}

.search-color-picker {
  width: 30px;
  height: 30px;
}

.search-color-text {
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.75rem;
  font-family: 'SFMono-Regular', 'Consolas', monospace;
}

.highlight-list {
  list-style: none;
  margin-top: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.highlight-item {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 0.6875rem;
  color: var(--color-text-secondary);
}

.highlight-chip {
  width: 12px;
  height: 12px;
  border: 1px solid var(--color-border);
  border-radius: 2px;
  flex-shrink: 0;
}

.highlight-hex {
  font-family: 'SFMono-Regular', 'Consolas', monospace;
}

.highlight-count {
  margin-left: auto;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

.highlight-remove {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--color-text-muted);
  cursor: pointer;

  &:hover {
    background-color: rgba(248, 81, 73, 0.15);
    color: var(--color-error);
  }
}

.highlight-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin-top: var(--space-2);
}

.brush-preview-dot {
  background-color: var(--color-text-primary);
  border-radius: 1px;
  transition: width var(--transition-fast), height var(--transition-fast);
}

/* ============================================================
   選択範囲ステータス
   ============================================================ */
.selection-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-2);
  padding: var(--space-1) var(--space-2);
  background-color: rgba(88, 166, 255, 0.1);
  border: 1px solid rgba(88, 166, 255, 0.3);
  border-radius: var(--radius-sm);
}

.selection-badge {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 0.6875rem;
  font-weight: 600;
  color: var(--color-primary-light);
}

.selection-badge-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--color-primary);
  animation: pulse-dot 1.2s ease-in-out infinite;
}

.selection-clear-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  background: transparent;
  border: 1px solid rgba(88, 166, 255, 0.4);
  border-radius: var(--radius-sm);
  color: var(--color-primary-light);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color var(--transition-fast), border-color var(--transition-fast);

  &:hover {
    background-color: rgba(248, 81, 73, 0.15);
    border-color: var(--color-error);
    color: var(--color-error);
  }
}

.dot-info {
  font-size: 0.75rem;
}

.label-computing {
  display: flex;
  align-items: center;
  gap: 4px;
}

.computing-dot {
  display: inline-block;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background-color: var(--color-primary);
  animation: pulse-dot 1s ease-in-out infinite;
}

@keyframes pulse-dot {
  0%, 100% { opacity: 1; }
  50%       { opacity: 0.2; }
}

.dot-stat {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 2px 0;
  color: var(--color-text-secondary);

  strong {
    color: var(--color-text-primary);
    font-variant-numeric: tabular-nums;
  }
}

/* ============================================================
   キャンバスエリア
   ============================================================ */
.canvas-column {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.canvas-info-bar {
  flex-shrink: 0;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-1) var(--space-4);
  background-color: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
  font-size: 0.75rem;
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;

  .info-item {
    display: inline-flex;
    align-items: baseline;
    gap: var(--space-1);
  }

  .info-key {
    color: var(--color-text-muted);
  }

  strong {
    color: var(--color-text-primary);
    font-weight: 600;
  }

  .info-sep {
    width: 1px;
    height: 12px;
    background-color: var(--color-border);
  }

  .info-computing {
    opacity: 0.4;
  }

  .info-error strong {
    color: var(--color-error);
  }

  .info-btn {
    padding: 1px var(--space-2);
    font-family: var(--font-sans);
    font-size: 0.75rem;
    color: var(--color-text-secondary);
    background: transparent;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: background-color var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);

    &:hover:not(:disabled) {
      background-color: var(--color-elevated);
      border-color: var(--color-primary);
      color: var(--color-primary-light);
    }

    &.danger:hover:not(:disabled) {
      border-color: var(--color-error);
      color: var(--color-error);
    }

    &:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
  }

  @media (max-width: 768px) {
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-3);
    padding: var(--space-1) var(--space-2);
  }
}

.restore-banner {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  flex-wrap: wrap;
  padding: var(--space-2) var(--space-4);
  font-size: 0.8125rem;
  color: var(--color-text-primary);
  background-color: rgba(88, 166, 255, 0.12);
  border-bottom: 1px solid rgba(88, 166, 255, 0.4);

  small {
    display: block;
    font-size: 0.75rem;
    color: var(--color-text-muted);
  }
}

.restore-banner-actions {
  display: flex;
  gap: var(--space-2);
}

.canvas-area {
  flex: 1;
  overflow: hidden;
  position: relative;
  background-color: var(--color-bg);
  display: flex;
  align-items: center;
  justify-content: center;
}

.canvas-viewport {
  position: relative;
  display: inline-block;
  line-height: 0;
}

.canvas-checker {
  position: absolute;
  top: 0;
  left: 0;
  background-image:
    linear-gradient(45deg, #3a3a3a 25%, transparent 25%),
    linear-gradient(-45deg, #3a3a3a 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #3a3a3a 75%),
    linear-gradient(-45deg, transparent 75%, #3a3a3a 75%);
  background-size: 16px 16px;
  background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  background-color: #2a2a2a;
}

.canvas-solid-bg {
  position: absolute;
  top: 0;
  left: 0;
}

.canvas-layer {
  position: absolute;
  top: 0;
  left: 0;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}

/* イベント受付レイヤー（cursor canvas が兼務） */
.canvas-interactive {
  cursor: crosshair;
}

/* ============================================================
   ダイアログ
   ============================================================ */
.dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: 200;
  background-color: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
}

.dialog-box {
  background-color: var(--color-panel);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  width: min(420px, 90vw);
  max-height: 90vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4) var(--space-5);
  border-bottom: 1px solid var(--color-border);
}

.dialog-title {
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-text-primary);
}

.dialog-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  cursor: pointer;

  &:hover {
    background-color: var(--color-elevated);
    color: var(--color-text-primary);
  }
}

.dialog-body {
  padding: var(--space-5);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.dialog-note {
  font-size: 0.8125rem;
  color: var(--color-text-muted);
  margin-top: var(--space-2);
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-4) var(--space-5);
  border-top: 1px solid var(--color-border);
}

/* ============================================================
   サイドパネル（インポート・エクスポート）
   ============================================================ */
.side-panel-overlay {
  position: fixed;
  inset: 0;
  z-index: 150;
  background-color: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: flex-end;
}

.side-panel {
  width: min(400px, 100vw);
  height: 100%;
  background-color: var(--color-panel);
  border-left: 1px solid var(--color-border);
  display: flex;
  flex-direction: column;
}

.side-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4) var(--space-5);
  border-bottom: 1px solid var(--color-border);
  flex-shrink: 0;
}

.side-panel-title {
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-text-primary);
}

.side-panel-body {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-5);
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
}

.side-panel-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-4) var(--space-5);
  border-top: 1px solid var(--color-border);
  flex-shrink: 0;
}

/* ============================================================
   インポート
   ============================================================ */
.drop-zone {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-4) var(--space-4);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-md);
  cursor: pointer;
  color: var(--color-text-secondary);
  font-size: 0.8125rem;
  text-align: center;
  transition: border-color var(--transition-fast), background-color var(--transition-fast);

  &:hover, &:focus-visible {
    border-color: var(--color-primary);
    background-color: rgba(88, 166, 255, 0.05);
    outline: none;
  }
}

.file-input-hidden {
  display: none;
}

.import-preview-wrap {
  margin-top: var(--space-3);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
}

.import-preview-img {
  max-width: 100%;
  max-height: 160px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  image-rendering: pixelated;
}

.import-natural-size {
  font-size: 0.75rem;
  color: var(--color-text-muted);
}

.radio-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.radio-label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.875rem;
  color: var(--color-text-secondary);
  cursor: pointer;

  input[type="radio"] {
    accent-color: var(--color-primary);
  }
}

.size-input-group {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 0.875rem;
  color: var(--color-text-secondary);

  .form-input-number {
    width: 72px;
  }
}

/* ============================================================
   エクスポート
   ============================================================ */
.format-tabs {
  display: flex;
  gap: var(--space-1);
  flex-wrap: wrap;
}

.format-tab {
  padding: var(--space-1) var(--space-3);
  font-size: 0.8125rem;
  font-weight: 500;
  background: var(--color-elevated);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: background-color var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);

  &:hover {
    border-color: var(--color-primary);
    color: var(--color-primary-light);
  }

  &.active {
    background-color: rgba(88, 166, 255, 0.15);
    border-color: var(--color-primary);
    color: var(--color-primary-light);
  }
}

.panel-notice,
.panel-warning {
  margin-bottom: var(--space-4);
  padding: var(--space-3) var(--space-4);
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--color-text-secondary);
  border-radius: var(--radius-md);

  strong {
    display: block;
    margin-bottom: var(--space-1);
    color: var(--color-primary-light);
  }
}

.panel-notice {
  background-color: rgba(88, 166, 255, 0.08);
  border: 1px solid rgba(88, 166, 255, 0.3);
}

.panel-warning {
  margin-top: var(--space-3);
  background-color: rgba(210, 153, 34, 0.1);
  border: 1px solid rgba(210, 153, 34, 0.4);
}

.import-svg-textarea {
  font-family: 'SFMono-Regular', 'Consolas', 'Liberation Mono', monospace;
  font-size: 0.75rem;
  line-height: 1.5;
  resize: vertical;
}

.panel-error {
  margin-top: var(--space-3);
  font-size: 0.8125rem;
  color: var(--color-error);
}

.filename-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);

  .form-input {
    flex: 1;
    min-width: 0;
  }
}

.filename-ext {
  flex-shrink: 0;
  font-size: 0.875rem;
  color: var(--color-text-muted);
}

.hint-text {
  margin-top: var(--space-2);
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--color-text-muted);
}

.quality-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.filesize-section {
  background-color: var(--color-elevated);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: var(--space-3) var(--space-4);
}

.filesize-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 3px 0;
  font-size: 0.8125rem;
  color: var(--color-text-secondary);

  strong {
    color: var(--color-text-primary);
    font-variant-numeric: tabular-nums;
  }
}

.svg-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.custom-size-row {
  margin-top: var(--space-2);
}

/* ============================================================
   モバイル対応ユーティリティ
   ============================================================ */

/* PC では sp-only を非表示 */
.sp-only {
  display: none !important;
}

@media (max-width: 768px) {
  /* モバイルでは sp-hidden を非表示、sp-only を表示 */
  .sp-hidden {
    display: none !important;
  }

  .sp-only {
    display: flex !important;
  }

  /* ツールバーのボタンラベルを隠してアイコンのみに */
  .btn-label {
    display: none;
  }

  /* ツールバー：折り返しを防ぎ横スクロール可能に */
  .studio-toolbar {
    flex-wrap: nowrap;
    overflow-x: auto;
    padding: var(--space-2);
    gap: var(--space-1);
  }

  .toolbar-left {
    flex-wrap: nowrap;
    gap: var(--space-1);
    flex-shrink: 0;
  }

  .toolbar-right {
    flex-shrink: 0;
  }

  /* ファイル名入力を短く */
  .filename-input {
    width: 80px;
  }

  /* 左パネル：アイコンバー化 */
  .tool-panel {
    width: 44px;
    padding: var(--space-2) var(--space-1);
    gap: 0;
    overflow-x: hidden;
  }

  .panel-section {
    padding: var(--space-2) var(--space-1);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-1);
  }

  /* ツールボタンをパネル幅に合わせる */
  .tool-buttons {
    grid-template-columns: 1fr;
  }

  .tool-btn {
    width: 32px;
    height: 32px;
  }

  /* カラーピッカーをパネル幅いっぱいに */
  .color-picker {
    width: 32px;
    height: 32px;
  }

  /* ズームコントロール：縦並び */
  .zoom-controls {
    flex-direction: column;
    gap: var(--space-1);
  }

  /* モバイル用太さスライダー：縦向き */
  .brush-size-sp {
    font-size: 0.6875rem;
    font-weight: 600;
    color: var(--color-text-primary);
    text-align: center;
  }

  .sp-only.opacity-slider {
    writing-mode: vertical-lr;
    direction: rtl;
    width: 24px;
    height: 60px;
  }

  /* サイドパネルをフルスクリーンに */
  .side-panel {
    width: 100vw;
    border-left: none;
  }

  /* ツールチップをモバイルでは非表示（タップなのでホバーなし） */
  [data-tooltip]::after {
    display: none !important;
  }
}
</style>
