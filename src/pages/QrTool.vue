<script setup lang="ts">
import { ref, computed, nextTick, onBeforeUnmount } from 'vue'
import QRCode from 'qrcode'
import jsQR from 'jsqr'

type TabId = 'generate' | 'decode'

interface TabItem {
  id: TabId
  label: string
}

const tabs: TabItem[] = [
  { id: 'generate', label: 'QR生成' },
  { id: 'decode', label: 'QR解析' },
]

// QRコード Version 40・誤り訂正レベルMのバイトモード最大容量。
// 日本語や絵文字は UTF-8 で複数バイトになるため、バイト数で判定する。
const MAX_QR_BYTES = 2331
const QR_SIZE = 280
// PNG保存時・画像解析時に四辺へ付ける白い余白（クワイエットゾーン）
const QUIET_ZONE = 24
// 解析時に縮小する長辺の上限
const MAX_DECODE_SIZE = 2400

const activeTab = ref<TabId>('generate')

// ---------- QR生成 ----------
const inputText = ref<string>('')
const generateError = ref<string>('')
const generatedText = ref<string>('')
const hasQr = ref<boolean>(false)
// 余白込みのPNG（プレビュー表示とダウンロードで共用。img表示にすることでスマホの長押し保存に対応）
const qrImageUrl = ref<string>('')
const qrCanvas = ref<HTMLCanvasElement | null>(null)

const byteLength = computed<number>(() => new TextEncoder().encode(inputText.value).length)
const charLength = computed<number>(() => Array.from(inputText.value).length)
const remainingBytes = computed<number>(() => MAX_QR_BYTES - byteLength.value)
const isOverLimit = computed<boolean>(() => remainingBytes.value < 0)
const countLabel = computed<string>(() => {
  const base = `${charLength.value.toLocaleString()}文字 / ${byteLength.value.toLocaleString()}バイト `
  return isOverLimit.value
    ? `${base}（${Math.abs(remainingBytes.value).toLocaleString()}バイト超過）`
    : `${base}（残り ${remainingBytes.value.toLocaleString()}バイト）`
})

const generateQr = async (): Promise<void> => {
  generateError.value = ''
  hasQr.value = false
  qrImageUrl.value = ''
  // 入力内容をそのまま格納する（前後の空白や改行も保持）
  const text = inputText.value
  if (text.length === 0) {
    generateError.value = '文字列を入力してください。'
    return
  }
  if (isOverLimit.value) {
    generateError.value =
      `文字列がQRコードの最大容量を超えています（${byteLength.value.toLocaleString()} / ${MAX_QR_BYTES.toLocaleString()}バイト）。`
    return
  }
  // canvas は v-show で常に存在するため、そのまま描画できる
  await nextTick()
  const canvas = qrCanvas.value
  if (!canvas) return
  try {
    await QRCode.toCanvas(canvas, text, {
      width: QR_SIZE,
      margin: 0,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#ffffff' },
    })
    const dataUrl = buildExportDataUrl(canvas)
    if (!dataUrl) {
      generateError.value = 'QRコードを生成できませんでした。'
      return
    }
    qrImageUrl.value = dataUrl
    generatedText.value = text
    hasQr.value = true
  } catch {
    generateError.value = 'QRコードを生成できませんでした。'
  }
}

// QRコードの四辺に白い余白（クワイエットゾーン）を付けたPNGのdata URLを作る
const buildExportDataUrl = (source: HTMLCanvasElement): string => {
  const exportCanvas = document.createElement('canvas')
  exportCanvas.width = source.width + QUIET_ZONE * 2
  exportCanvas.height = source.height + QUIET_ZONE * 2
  const ctx = exportCanvas.getContext('2d')
  if (!ctx) return ''
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height)
  ctx.drawImage(source, QUIET_ZONE, QUIET_ZONE, source.width, source.height)
  return exportCanvas.toDataURL('image/png')
}

const downloadQr = (): void => {
  if (!qrImageUrl.value) return
  const a = document.createElement('a')
  a.href = qrImageUrl.value
  a.download = 'static-qr.png'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

// ---------- QR解析 ----------
const decodeError = ref<string>('')
const decodedText = ref<string>('')
const hasDecoded = ref<boolean>(false)
const previewUrl = ref<string>('')
const isDragging = ref<boolean>(false)
const copyLabel = ref<string>('内容をコピー')

const revokePreview = (): void => {
  if (previewUrl.value) {
    URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = ''
  }
}

const decodeQr = async (file: File | undefined): Promise<void> => {
  decodeError.value = ''
  hasDecoded.value = false
  copyLabel.value = '内容をコピー'
  if (!file || !file.type.startsWith('image/')) {
    decodeError.value = '画像ファイルを選択してください。'
    return
  }
  revokePreview()
  previewUrl.value = URL.createObjectURL(file)
  try {
    const bitmap = await createImageBitmap(file)
    // 大きすぎる画像を縮小
    const scale = Math.min(1, MAX_DECODE_SIZE / Math.max(bitmap.width, bitmap.height))
    const scaledWidth = Math.max(1, Math.round(bitmap.width * scale))
    const scaledHeight = Math.max(1, Math.round(bitmap.height * scale))
    // 画像の四辺に白い余白を追加してから解析する。
    // QRコードが画像端ぎりぎりにある場合の検出を助ける。
    const canvas = document.createElement('canvas')
    canvas.width = scaledWidth + QUIET_ZONE * 2
    canvas.height = scaledHeight + QUIET_ZONE * 2
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      bitmap.close()
      decodeError.value = '画像を読み込めませんでした。'
      return
    }
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, QUIET_ZONE, QUIET_ZONE, scaledWidth, scaledHeight)
    bitmap.close()
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const code = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth',
    })
    if (!code) {
      decodeError.value = 'QRコードを検出できませんでした。'
      return
    }
    // URLでもアクセスせず、格納された文字列として表示
    decodedText.value = code.data
    hasDecoded.value = true
  } catch {
    decodeError.value = '画像を読み込めませんでした。'
  }
}

const onFileChange = (e: Event): void => {
  const input = e.target as HTMLInputElement
  void decodeQr(input.files?.[0])
}

const onDrop = (e: DragEvent): void => {
  isDragging.value = false
  void decodeQr(e.dataTransfer?.files[0])
}

const copyDecoded = async (): Promise<void> => {
  try {
    await navigator.clipboard.writeText(decodedText.value)
    copyLabel.value = 'コピーしました'
  } catch {
    copyLabel.value = 'コピーできませんでした'
  }
}

onBeforeUnmount(revokePreview)
</script>

<template>
  <div class="page-wrapper">
    <div class="page-title-block">
      <h1 class="page-title">QRコードツール</h1>
      <p class="page-subtitle">文字列からQRコードを生成・画像からQRコードを解析します</p>
    </div>

    <div class="tabs" role="tablist">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        class="tab-btn"
        :class="{ active: activeTab === tab.id }"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        @click="activeTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- QR生成 -->
    <section v-show="activeTab === 'generate'" class="card">
      <label class="form-label" for="qr-input">生成する文字列</label>
      <textarea
        id="qr-input"
        class="form-input qr-textarea"
        v-model="inputText"
        rows="4"
        placeholder="URL・メッセージ・暗号文など、好きな文字列を入力"
      ></textarea>
      <p class="char-count" :class="{ over: isOverLimit }" aria-live="polite">{{ countLabel }}</p>

      <div class="action-row">
        <button class="btn-primary" type="button" @click="generateQr">QRコード生成</button>
      </div>
      <p v-if="generateError" class="status-error" role="alert">{{ generateError }}</p>

      <div v-show="hasQr" class="qr-output">
        <!-- 描画用canvas（非表示）。表示は余白込みのimgにして、スマホで長押し保存できるようにする -->
        <canvas ref="qrCanvas" class="qr-canvas-source" :width="QR_SIZE" :height="QR_SIZE"></canvas>
        <img v-if="qrImageUrl" class="qr-image" :src="qrImageUrl" alt="生成したQRコード（長押しで保存できます）" />
        <p class="small-text">スマホではQRコードを長押しして画像を保存できます（余白込み）。</p>
        <p class="qr-preview-text">{{ generatedText }}</p>
        <button class="btn-secondary" type="button" @click="downloadQr">PNGダウンロード</button>
      </div>

      <p class="info-box success">
        入力した文字列をそのまま格納した静的QRコードを生成します。
        URL以外の文字列や暗号文なども利用できます。
      </p>
    </section>

    <!-- QR解析 -->
    <section v-show="activeTab === 'decode'" class="card">
      <span class="form-label">QRコード画像を選択</span>
      <div
        class="drop-zone"
        :class="{ dragging: isDragging }"
        @dragenter.prevent="isDragging = true"
        @dragover.prevent="isDragging = true"
        @dragleave.prevent="isDragging = false"
        @drop.prevent="onDrop"
      >
        <strong class="drop-title">画像をここにドロップ</strong>
        <p class="small-text">または画像ファイルを選択してください。</p>
        <input
          class="file-input"
          type="file"
          accept="image/*"
          aria-label="QRコード画像を選択"
          @change="onFileChange"
        />
      </div>

      <img v-if="previewUrl" class="image-preview" :src="previewUrl" alt="選択した画像" />
      <p v-if="decodeError" class="status-error" role="alert">{{ decodeError }}</p>

      <div v-if="hasDecoded" class="decode-result">
        <label class="form-label" for="qr-decoded">解析結果</label>
        <textarea
          id="qr-decoded"
          class="form-input qr-textarea mono"
          :value="decodedText"
          rows="4"
          readonly
        ></textarea>
        <div class="action-row">
          <button class="btn-primary" type="button" @click="copyDecoded">{{ copyLabel }}</button>
        </div>
        <p class="info-box success">
          URLであっても自動アクセスしません。文字列として表示するだけです。
        </p>
      </div>

      <p class="info-box warning">
        <strong>セキュリティ上の注意</strong><br />
        QRコードに含まれるURLの安全性は保証できません。
        表示されたドメインを確認し、怪しいURLは開かないでください。
      </p>
    </section>

    <!-- 仕様 -->
    <div class="spec-section">
      <p class="spec-title">仕様</p>
      <div class="spec-item">
        <p>QRコードの生成・解析はブラウザ内で実行します。入力した文字列や画像を外部サーバーに送信する処理はありません。</p>
      </div>
      <div class="spec-item">
        <span class="spec-item-label">生成</span>
        <p>誤り訂正レベルMで、UTF-8 換算で最大 {{ MAX_QR_BYTES.toLocaleString() }} バイトまで格納できます。PNG保存時は周囲に {{ QUIET_ZONE }}px の白い余白を付けます。</p>
      </div>
      <div class="spec-item">
        <span class="spec-item-label">解析</span>
        <p>長辺が {{ MAX_DECODE_SIZE.toLocaleString() }}px を超える画像は縮小し、四辺に白い余白を付けてから読み取ります。</p>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.tabs {
  display: flex;
  gap: var(--space-2);
  margin-bottom: var(--space-4);
}

.tab-btn {
  flex: 1;
  padding: var(--space-3);
  font-family: var(--font-sans);
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-text-secondary);
  background-color: var(--color-panel);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: background-color var(--transition-fast),
              border-color var(--transition-fast),
              color var(--transition-fast);

  &:hover {
    color: var(--color-text-primary);
    border-color: var(--color-primary);
  }

  &.active {
    color: var(--color-primary-light);
    background-color: rgba(88, 166, 255, 0.1);
    border-color: var(--color-primary);
  }
}

.qr-textarea {
  min-height: 110px;
  resize: vertical;
  overflow-wrap: anywhere;

  &.mono {
    font-family: 'SFMono-Regular', 'Consolas', 'Liberation Mono', monospace;
    font-size: 0.8125rem;
  }
}

.char-count {
  margin-top: var(--space-1);
  font-size: 0.75rem;
  color: var(--color-text-muted);
  text-align: right;

  &.over {
    color: var(--color-error);
    font-weight: 600;
  }
}

.action-row {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-4);

  button {
    flex: 1;
  }
}

.status-error {
  margin-top: var(--space-3);
  font-size: 0.8125rem;
  color: var(--color-error);
}

.qr-output {
  margin-top: var(--space-6);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);

  .btn-secondary {
    width: 100%;
  }
}

.qr-canvas-source {
  display: none;
}

/* 余白(白)込みの画像。暗いテーマ上でも読み取れる */
.qr-image {
  display: block;
  max-width: 100%;
  height: auto;
  border-radius: var(--radius-md);
  /* 長押しメニューを出せるよう、選択・コールアウトを無効化しない */
  -webkit-touch-callout: default;
  user-select: auto;
}

.qr-preview-text {
  max-width: 100%;
  font-size: 0.75rem;
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.drop-zone {
  padding: var(--space-6) var(--space-3);
  text-align: center;
  background-color: var(--color-surface);
  border: 2px dashed var(--color-border);
  border-radius: var(--radius-lg);
  transition: background-color var(--transition-fast), border-color var(--transition-fast);

  &.dragging {
    background-color: rgba(88, 166, 255, 0.1);
    border-color: var(--color-primary);
  }
}

.drop-title {
  color: var(--color-text-primary);
}

.small-text {
  font-size: 0.75rem;
  color: var(--color-text-secondary);
  line-height: 1.6;
}

.file-input {
  max-width: 100%;
  margin-top: var(--space-4);
  font-size: 0.8125rem;
  color: var(--color-text-secondary);
}

.image-preview {
  display: block;
  max-width: 100%;
  max-height: 300px;
  margin: var(--space-4) auto;
  object-fit: contain;
}

.decode-result {
  margin-top: var(--space-5);
}

.info-box {
  margin-top: var(--space-5);
  padding: var(--space-3);
  font-size: 0.75rem;
  line-height: 1.7;
  color: var(--color-text-secondary);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);

  &.success {
    background-color: rgba(63, 185, 80, 0.1);
    border-color: rgba(63, 185, 80, 0.4);
  }

  &.warning {
    background-color: rgba(210, 153, 34, 0.1);
    border-color: rgba(210, 153, 34, 0.4);
  }
}
</style>
