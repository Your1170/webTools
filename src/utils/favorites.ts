/**
 * お気に入り管理（localStorage に登録順で保存）
 * モジュールスコープで状態を持つため、Top / Sidebar で共有される。
 */
import { computed, ref } from 'vue'
import { pageLinks, type TypePageLinks } from '../router/path'

const STORAGE_KEY = 'webtools:favorites'
const TOP_PATH = '/'

const loadFavorites = (): string[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    // 存在するツールのパスのみ・重複なしに絞る（Top は対象外）
    const valid = new Set(pageLinks.map(p => p.path).filter(p => p !== TOP_PATH))
    const result: string[] = []
    for (const item of parsed) {
      if (typeof item === 'string' && valid.has(item) && !result.includes(item)) {
        result.push(item)
      }
    }
    return result
  } catch {
    return []
  }
}

// 登録順のパス一覧
const favoritePaths = ref<string[]>(loadFavorites())

const saveFavorites = (): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(favoritePaths.value))
  } catch {
    // 保存できない環境（プライベートモード等）ではメモリ上のみで動作させる
  }
}

export const useFavorites = () => {
  const isFavorite = (path: string): boolean => favoritePaths.value.includes(path)

  const toggleFavorite = (path: string): void => {
    if (path === TOP_PATH) return
    favoritePaths.value = isFavorite(path)
      ? favoritePaths.value.filter(p => p !== path)
      : [...favoritePaths.value, path]
    saveFavorites()
  }

  // Top 以外のツールのうち、お気に入り（登録順）
  const favoriteLinks = computed<TypePageLinks[]>(() =>
    favoritePaths.value
      .map(path => pageLinks.find(p => p.path === path))
      .filter((p): p is TypePageLinks => p !== undefined),
  )

  // Top 以外のツールのうち、お気に入りでないもの（定義順）
  const otherLinks = computed<TypePageLinks[]>(() =>
    pageLinks.filter(p => p.path !== TOP_PATH && !favoritePaths.value.includes(p.path)),
  )

  // サイドバー用：Top → お気に入り（登録順）→ その他
  const sortedLinks = computed<TypePageLinks[]>(() => {
    const top = pageLinks.filter(p => p.path === TOP_PATH)
    return [...top, ...favoriteLinks.value, ...otherLinks.value]
  })

  return { isFavorite, toggleFavorite, favoriteLinks, otherLinks, sortedLinks }
}
