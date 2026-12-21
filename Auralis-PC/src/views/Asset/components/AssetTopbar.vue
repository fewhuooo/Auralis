<template>
  <header class="asset-topbar">
    <div class="topbar-left">
      <button
        type="button"
        class="topbar-back-btn"
        :disabled="activeNav.kind === 'all'"
        :title="t({ 'zh-CN': '返回资料库根目录', en: 'Back to library root', ja: 'ライブラリルートに戻る' })"
        :aria-label="t({ 'zh-CN': '返回上一级', en: 'Go back', ja: '戻る' })"
        @click="emit('navigateAll')"
      >
        <IconArrowLeft :size="16" :stroke-width="2" />
      </button>

      <nav class="breadcrumbs" :aria-label="t({ 'zh-CN': '资料库路径', en: 'Library breadcrumb', ja: 'ライブラリのパンくずリスト' })">
        <button
          type="button"
          class="crumb-btn"
          :class="{ 'is-current': activeNav.kind === 'all' }"
          @click="emit('navigateAll')"
        >
          {{ t({ 'zh-CN': '资料库', en: 'Library', ja: 'ライブラリ' }) }}
        </button>

        <template v-if="activeNav.kind === 'subject'">
          <span class="crumb-sep" aria-hidden="true">/</span>
          <span class="crumb-current" :title="currentSubject?.name || t({ 'zh-CN': '学科文件夹', en: 'Subject folder', ja: '科目フォルダ' })">
            {{ currentSubject?.name || t({ 'zh-CN': '学科文件夹', en: 'Subject folder', ja: '科目フォルダ' }) }}
          </span>
        </template>
      </nav>
    </div>

    <div class="topbar-actions">
      <label class="search-box">
        <IconSearch :size="14" :stroke-width="1.9" class="search-icon" />
        <input
          :value="searchQuery"
          type="text"
          class="search-input"
          :placeholder="t({ 'zh-CN': '搜索文件或学科...', en: 'Search files or subjects…', ja: 'ファイルや科目を検索…' })"
          :aria-label="t({ 'zh-CN': '搜索文件或学科', en: 'Search files or subjects', ja: 'ファイルや科目を検索' })"
          @input="handleSearchInput"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="search-clear"
          :aria-label="t({ 'zh-CN': '清空搜索', en: 'Clear search', ja: '検索をクリア' })"
          @click="emit('update:searchQuery', '')"
        >
          <IconX :size="12" :stroke-width="2.2" />
        </button>
      </label>

      <div :ref="bindSortDropdownElement" class="sort-group">
        <div class="sort-dropdown">
          <button
            type="button"
            class="sort-trigger"
            aria-haspopup="listbox"
            :aria-expanded="showSortMenu"
            :aria-label="t({ 'zh-CN': '排序字段', en: 'Sort by', ja: '並び替え項目' })"
            @click="emit('toggleSortMenu')"
          >
            <span>{{ activeSortLabel }}</span>
            <IconChevronDown :size="13" :stroke-width="2" class="sort-chevron" />
          </button>
          <div v-if="showSortMenu" class="sort-menu" role="listbox" :aria-label="t({ 'zh-CN': '排序方式', en: 'Sort options', ja: '並び替え方法' })">
            <button
              v-for="option in SORT_OPTIONS"
              :key="option.field"
              type="button"
              role="option"
              class="sort-option"
              :class="{ 'is-active': sortField === option.field }"
              :aria-selected="sortField === option.field"
              @click="emit('selectSortField', option.field)"
            >
              <span>{{ t(option.label) }}</span>
              <IconCheck v-if="sortField === option.field" :size="14" :stroke-width="2.2" />
            </button>
          </div>
        </div>
        <button
          type="button"
          class="sort-dir-btn"
          :title="sortAscending ? t({ 'zh-CN': '升序', en: 'Ascending', ja: '昇順' }) : t({ 'zh-CN': '降序', en: 'Descending', ja: '降順' })"
          :aria-label="sortAscending ? t({ 'zh-CN': '切换为降序', en: 'Switch to descending', ja: '降順に切り替え' }) : t({ 'zh-CN': '切换为升序', en: 'Switch to ascending', ja: '昇順に切り替え' })"
          @click="emit('toggleSortDirection')"
        >
          <IconSortAscending v-if="sortAscending" :size="15" :stroke-width="1.9" />
          <IconSortDescending v-else :size="15" :stroke-width="1.9" />
        </button>
      </div>

      <button
        type="button"
        class="import-btn"
        :disabled="isUploading"
        @click="emit('openImport')"
      >
        <IconPlus :size="15" :stroke-width="2.2" />
        <span>{{ t({ 'zh-CN': '导入', en: 'Import', ja: '取り込み' }) }}</span>
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { t } from '@/i18n'
import {
  IconArrowLeft,
  IconCheck,
  IconChevronDown,
  IconPlus,
  IconSearch,
  IconSortAscending,
  IconSortDescending,
  IconX,
} from '@tabler/icons-vue'
import { SORT_OPTIONS } from '../assetFormatters'
import type { NavState, SortField, SubjectModel } from '../assetTypes'

const props = defineProps<{
  activeNav: NavState
  currentSubject: SubjectModel | null
  searchQuery: string
  sortField: SortField
  sortAscending: boolean
  showSortMenu: boolean
  activeSortLabel: string
  isUploading: boolean
  bindSortDropdown: (el: HTMLElement | null) => void
}>()

const emit = defineEmits<{
  navigateAll: []
  'update:searchQuery': [value: string]
  toggleSortMenu: []
  selectSortField: [field: SortField]
  toggleSortDirection: []
  openImport: []
}>()

const bindSortDropdownElement = (el: Element | ComponentPublicInstance | null) => {
  props.bindSortDropdown(el instanceof HTMLElement ? el : null)
}

const handleSearchInput = (event: Event) => {
  const target = event.target
  if (target instanceof HTMLInputElement) {
    emit('update:searchQuery', target.value)
  }
}
</script>

<style scoped>
.asset-topbar {
  height: 52px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 20px;
  background: var(--asset-surface);
  border-bottom: 1px solid var(--asset-border);
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.topbar-back-btn {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid var(--asset-border);
  background: transparent;
  color: var(--asset-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.topbar-back-btn:hover:not(:disabled) {
  background: var(--asset-hover);
}

.topbar-back-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.breadcrumbs {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13.5px;
}

.crumb-btn {
  border: none;
  background: transparent;
  padding: 4px 8px;
  border-radius: 6px;
  color: var(--asset-text-muted);
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.crumb-btn:hover {
  background: var(--asset-hover);
  color: var(--asset-text);
}

.crumb-btn.is-current {
  color: var(--asset-text);
  font-weight: 600;
}

.crumb-sep {
  color: var(--asset-text-muted);
  opacity: 0.6;
}

.crumb-current {
  color: var(--asset-text);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.topbar-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
  width: 220px;
  height: 32px;
  padding: 0 26px 0 30px;
  border-radius: 8px;
  background: var(--asset-surface-muted);
  border: 1px solid transparent;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.search-box:focus-within {
  background: var(--asset-surface);
  border-color: var(--asset-accent-ring);
}

.search-icon {
  position: absolute;
  left: 10px;
  color: var(--asset-text-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--asset-text);
  font-size: 12.5px;
  outline: none;
}

.search-input::placeholder {
  color: var(--asset-text-muted);
}

.search-clear {
  position: absolute;
  right: 6px;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: var(--asset-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.search-clear:hover {
  background: var(--asset-hover);
  color: var(--asset-text);
}

.sort-group {
  position: relative;
  display: inline-flex;
  align-items: center;
  height: 32px;
  border-radius: 8px;
  background: var(--asset-surface-muted);
  border: 1px solid var(--asset-border);
  overflow: visible;
}

.sort-dropdown {
  position: relative;
  height: 100%;
  display: inline-flex;
  align-items: center;
}

.sort-trigger {
  height: 100%;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: none;
  border-radius: 7px 0 0 7px;
  background: transparent;
  color: var(--asset-text);
  font-size: 12.5px;
  padding: 0 9px 0 11px;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.sort-trigger:hover {
  background: var(--asset-hover);
}

.sort-chevron {
  color: var(--asset-text-muted);
}

.sort-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  min-width: 132px;
  padding: 5px;
  border-radius: 10px;
  background: #FFFFFF;
  border: 1px solid rgba(17, 17, 15, 0.1);
  box-shadow: 0 10px 26px rgba(17, 17, 15, 0.12);
}

html.dark .sort-menu {
  background: #242320;
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
}

.sort-option {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--asset-text);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.sort-option:hover {
  background: #ECEAE4;
}

html.dark .sort-option:hover {
  background: #31302C;
}

.sort-option.is-active {
  color: var(--asset-accent);
  font-weight: 600;
}

.sort-dir-btn {
  width: 28px;
  height: 100%;
  border: none;
  border-radius: 0 7px 7px 0;
  border-left: 1px solid var(--asset-border);
  background: transparent;
  color: var(--asset-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.sort-dir-btn:hover {
  background: var(--asset-hover);
  color: var(--asset-text);
}

@media (max-width: 960px) {
  .asset-topbar {
    padding: 0 12px;
    gap: 10px;
  }

  .search-box {
    width: 150px;
  }
}
</style>
