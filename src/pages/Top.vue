<script setup lang="ts">
import { computed } from 'vue'
import type { TypePageLinks } from '../router/path'
import { useFavorites } from '../utils/favorites'

// 一覧に並べる項目（見出しもアニメーション対象にするため同じリストに含める）
interface HeadingItem {
  kind: 'heading'
  key: string
  label: string
}
interface ToolItem {
  kind: 'tool'
  key: string
  page: TypePageLinks
  favorite: boolean
}
type ListItem = HeadingItem | ToolItem

const { favoriteLinks, otherLinks, toggleFavorite } = useFavorites()

// お気に入り（登録順）→ その他（定義順）。お気に入りがある場合のみ見出しを表示する
const listItems = computed<ListItem[]>(() => {
  const items: ListItem[] = []
  if (favoriteLinks.value.length > 0) {
    items.push({ kind: 'heading', key: 'heading-favorite', label: 'お気に入り' })
    for (const page of favoriteLinks.value) {
      items.push({ kind: 'tool', key: page.path, page, favorite: true })
    }
    if (otherLinks.value.length > 0) {
      items.push({ kind: 'heading', key: 'heading-all', label: 'すべてのツール' })
    }
  }
  for (const page of otherLinks.value) {
    items.push({ kind: 'tool', key: page.path, page, favorite: false })
  }
  return items
})
</script>

<template>
  <div class="page-wrapper">
    <div class="page-title-block">
      <h1 class="page-title">WebTools</h1>
      <p class="page-subtitle">ちょっとした開発作業に使えるツール集</p>
    </div>

    <transition-group tag="div" name="tool-reorder" class="tools-grid">
      <template v-for="item in listItems" :key="item.key">
        <p v-if="item.kind === 'heading'" class="section-label tools-heading">
          {{ item.label }}
        </p>
        <div v-else class="tool-card" :class="{ favorite: item.favorite }">
          <router-link class="tool-card-link" :to="item.page.path">
            <span class="tool-card-name">{{ item.page.name }}</span>
            <span class="tool-card-arrow" aria-hidden="true">→</span>
          </router-link>
          <button
            class="fav-btn"
            :class="{ active: item.favorite }"
            type="button"
            :aria-pressed="item.favorite"
            :aria-label="item.favorite
              ? `${item.page.name}をお気に入りから解除`
              : `${item.page.name}をお気に入りに登録`"
            :title="item.favorite ? 'お気に入りを解除' : 'お気に入りに登録'"
            @click="toggleFavorite(item.page.path)"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              :fill="item.favorite ? 'currentColor' : 'none'"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>
            </svg>
          </button>
        </div>
      </template>
    </transition-group>
  </div>
</template>

<style lang="scss" scoped>
.tools-grid {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.tools-heading {
  margin-bottom: 0;
  &:not(:first-child) {
    margin-top: var(--space-3);
  }
}

.tool-card {
  display: flex;
  align-items: stretch;
  background-color: var(--color-panel);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  transition: background-color var(--transition-fast),
              border-color var(--transition-fast);

  &:hover {
    background-color: var(--color-elevated);
    border-color: var(--color-primary);

    .tool-card-arrow {
      color: var(--color-primary-light);
      transform: translateX(3px);
    }
  }
}

.tool-card-link {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-5) var(--space-6);
  text-decoration: none;
}

.tool-card-name {
  font-size: 0.9375rem;
  font-weight: 500;
  color: var(--color-text-primary);
}

.tool-card-arrow {
  font-size: 1rem;
  color: var(--color-text-muted);
  transition: color var(--transition-fast), transform var(--transition-fast);
}

.fav-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  /* スマホでも押しやすいタップ領域 */
  min-width: 48px;
  background: transparent;
  border: none;
  border-left: 1px solid var(--color-border);
  border-radius: 0 var(--radius-lg) var(--radius-lg) 0;
  color: var(--color-text-muted);
  cursor: pointer;
  transition: color var(--transition-fast), background-color var(--transition-fast);

  &:hover {
    color: var(--color-warning);
    background-color: var(--color-surface);
  }

  &.active {
    color: var(--color-warning);
  }
}

/* 並び替え・追加・削除のアニメーション */
.tool-reorder-move,
.tool-reorder-enter-active,
.tool-reorder-leave-active {
  transition: transform 0.35s ease, opacity 0.35s ease;
}

.tool-reorder-enter-from,
.tool-reorder-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

/* 削除される要素はレイアウトから外して、残りの要素の移動を滑らかにする */
.tool-reorder-leave-active {
  position: absolute;
  left: 0;
  right: 0;
}

@media (prefers-reduced-motion: reduce) {
  .tool-reorder-move,
  .tool-reorder-enter-active,
  .tool-reorder-leave-active {
    transition: none;
  }
}
</style>
