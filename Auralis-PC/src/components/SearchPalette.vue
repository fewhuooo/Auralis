<template>
  <Teleport to="body">
    <Transition name="palette">
      <div v-if="isVisible" class="palette-backdrop" @click="close">
        <div class="palette-container" @click.stop>
          <div class="palette-header">
            <IconSearch class="search-icon" :size="20" :stroke-width="2" />
            <input
              ref="searchInput"
              v-model="query"
              class="palette-input"
              :placeholder="t(messages.search)"
              :aria-label="t(messages.search)"
              @keydown.esc="close"
              @keydown="handleKeyNav"
            />
            <button class="close-btn" :aria-label="t(messages.close)" @click="close">ESC</button>
          </div>

          <div class="palette-filters" role="tablist" :aria-label="t(messages.filterLabel)">
            <button
              v-for="option in filterOptions"
              :key="option.value"
              type="button"
              role="tab"
              class="filter-tab"
              :class="{ 'is-active': activeFilter === option.value }"
              :aria-selected="activeFilter === option.value"
              @click="activeFilter = option.value"
            >
              {{ option.label }}
            </button>
          </div>

          <div v-if="query.trim()" class="palette-body">
            <div v-if="isSearching" class="search-loading">
              <span class="loading-spinner"></span> {{ t(messages.loading) }}
            </div>
            <template v-else>
              <div v-for="group in groupedResults" :key="group.type" class="result-group">
                <div class="group-title">{{ group.label }}</div>
                <div
                  v-for="entry in group.entries"
                  :key="`${entry.item.resourceType}:${entry.item.id}`"
                  class="result-item"
                  :class="{ 'is-selected': selectedIndex === entry.flatIndex }"
                  @click="selectResult(entry.item)"
                >
                  <span class="icon">
                    <component :is="typeIcons[entry.item.resourceType]" :size="18" :stroke-width="1.8" />
                  </span>
                  <div class="text">
                    <span class="title">{{ entry.item.title }}</span>
                    <span v-if="entry.subtitle" class="desc">{{ entry.subtitle }}</span>
                  </div>
                </div>
              </div>

              <div v-if="groupedResults.length === 0" class="no-result">
                {{ t(messages.noMatches) }}
              </div>
            </template>
          </div>

          <div v-else class="palette-footer">
            <div class="hint-item"><kbd>↑</kbd> <kbd>↓</kbd> {{ t(messages.navigate) }}</div>
            <div class="hint-item"><kbd>Enter</kbd> {{ t(messages.confirm) }}</div>
            <div class="hint-item"><kbd>Esc</kbd> {{ t(messages.cancel) }}</div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type Component } from 'vue'
import { useRouter } from 'vue-router'
import { IconBooks, IconChecklist, IconFileText, IconHexagon, IconNotes, IconSearch } from '@tabler/icons-vue'
import { t, type Message } from '@/i18n'
import { useAuthStore } from '@/store/useAuthStore'
import type { LocalSearchResourceType } from '@/services/localCore'
import {
  GLOBAL_SEARCH_TYPE_ORDER,
  resolveGlobalSearchRoute,
  searchGlobalLocal,
  type GlobalSearchFilter,
  type GlobalSearchItem,
} from '@/services/globalSearch'

const messages = {
  search: { 'zh-CN': '搜索学科、知识块、笔记、资料、任务...', en: 'Search subjects, blocks, notes, materials, tasks…', ja: '科目・知識ブロック・ノート・資料・タスクを検索…' },
  close: { 'zh-CN': '关闭搜索', en: 'Close search', ja: '検索を閉じる' },
  filterLabel: { 'zh-CN': '筛选资源类型', en: 'Filter resource types', ja: '種別で絞り込み' },
  filterAll: { 'zh-CN': '全部', en: 'All', ja: 'すべて' },
  typeSubject: { 'zh-CN': '学科', en: 'Subjects', ja: '科目' },
  typeBlock: { 'zh-CN': '知识块', en: 'Knowledge blocks', ja: '知識ブロック' },
  typeNote: { 'zh-CN': '笔记', en: 'Notes', ja: 'ノート' },
  typeSource: { 'zh-CN': '资料', en: 'Materials', ja: '資料' },
  typeTask: { 'zh-CN': '任务', en: 'Tasks', ja: 'タスク' },
  loading: { 'zh-CN': '正在本地检索全部学习资源...', en: 'Searching local study resources…', ja: 'ローカルの学習リソースを検索中…' },
  noMatches: { 'zh-CN': '未匹配到本地学习资源', en: 'No matching local study resources', ja: '一致するローカルの学習リソースはありません' },
  navigate: { 'zh-CN': '导航', en: 'Navigate', ja: '移動' },
  confirm: { 'zh-CN': '确认', en: 'Confirm', ja: '決定' },
  cancel: { 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' },
  sourceFile: { 'zh-CN': '文件', en: 'File', ja: 'ファイル' },
  sourceText: { 'zh-CN': '文本', en: 'Text', ja: 'テキスト' },
  sourceWeb: { 'zh-CN': '网页', en: 'Web', ja: 'Web' },
  taskTodo: { 'zh-CN': '待办', en: 'To do', ja: '未着手' },
  taskInProgress: { 'zh-CN': '进行中', en: 'In progress', ja: '進行中' },
  taskDone: { 'zh-CN': '已完成', en: 'Done', ja: '完了' },
  taskCancelled: { 'zh-CN': '已取消', en: 'Cancelled', ja: 'キャンセル' },
} satisfies Record<string, Message>

const typeIcons: Record<LocalSearchResourceType, Component> = {
  SUBJECT: IconBooks,
  KNOWLEDGE_BLOCK: IconHexagon,
  NOTE: IconNotes,
  SOURCE: IconFileText,
  TASK: IconChecklist,
}

const typeMessages: Record<LocalSearchResourceType, Message> = {
  SUBJECT: messages.typeSubject,
  KNOWLEDGE_BLOCK: messages.typeBlock,
  NOTE: messages.typeNote,
  SOURCE: messages.typeSource,
  TASK: messages.typeTask,
}

const taskStatusMessages: Record<string, Message> = {
  TODO: messages.taskTodo,
  IN_PROGRESS: messages.taskInProgress,
  DONE: messages.taskDone,
  CANCELLED: messages.taskCancelled,
}

const sourceKindMessages: Record<string, Message> = {
  FILE: messages.sourceFile,
  TEXT: messages.sourceText,
  URL: messages.sourceWeb,
}

const router = useRouter()
const authStore = useAuthStore()
const loginGeneration = authStore.loginGeneration
const canSearch = computed(() => authStore.isAuthenticated && authStore.loginGeneration === loginGeneration)

const isVisible = ref(false)
const query = ref('')
const activeFilter = ref<GlobalSearchFilter>('ALL')
const searchInput = ref<HTMLInputElement | null>(null)

const searchResults = ref<GlobalSearchItem[]>([])
const isSearching = ref(false)
const selectedIndex = ref(-1)

const filterOptions = computed<Array<{ value: GlobalSearchFilter; label: string }>>(() => [
  { value: 'ALL', label: t(messages.filterAll) },
  ...GLOBAL_SEARCH_TYPE_ORDER.map((type) => ({ value: type, label: t(typeMessages[type]) })),
])

const groupedResults = computed(() => {
  const buckets = new Map<LocalSearchResourceType, GlobalSearchItem[]>()
  for (const item of searchResults.value) {
    const bucket = buckets.get(item.resourceType) ?? []
    bucket.push(item)
    buckets.set(item.resourceType, bucket)
  }

  const groups: Array<{
    type: LocalSearchResourceType
    label: string
    entries: Array<{ item: GlobalSearchItem; subtitle: string; flatIndex: number }>
  }> = []
  let flatIndex = 0
  for (const type of GLOBAL_SEARCH_TYPE_ORDER) {
    const items = buckets.get(type)
    if (!items || items.length === 0) continue
    groups.push({
      type,
      label: t(typeMessages[type]),
      entries: items.map((item) => ({
        item,
        subtitle: formatSubtitle(item),
        flatIndex: flatIndex++,
      })),
    })
  }
  return groups
})

const flatResults = computed(() =>
  groupedResults.value.flatMap((group) => group.entries.map((entry) => entry.item)),
)

function formatExcerpt(text: string | null, maxLength: number): string {
  if (!text) return ''
  const compact = text.replace(/\s+/g, ' ').trim()
  if (!compact) return ''
  return compact.length > maxLength ? `${compact.slice(0, maxLength)}...` : compact
}

function formatSourceKind(raw: string | null): string {
  if (!raw) return ''
  const matched = sourceKindMessages[raw.trim().toUpperCase()]
  return matched ? t(matched) : raw
}

function formatTaskStatus(raw: string | null): string {
  if (!raw) return ''
  const matched = taskStatusMessages[raw]
  return matched ? t(matched) : raw
}

function formatSubtitle(item: GlobalSearchItem): string {
  if (item.resourceType === 'SUBJECT') return formatExcerpt(item.snippet, 60)
  if (item.resourceType === 'SOURCE') {
    return [item.subjectName, formatSourceKind(item.snippet)].filter(Boolean).join(' · ')
  }
  if (item.resourceType === 'TASK') {
    return [item.subjectName, formatTaskStatus(item.snippet)].filter(Boolean).join(' · ')
  }
  return [item.subjectName, formatExcerpt(item.snippet, 50)].filter(Boolean).join(' · ')
}

watch([query, isVisible, activeFilter], ([value, visible, filter], _, onCleanup) => {
  selectedIndex.value = -1
  if (!visible || !value.trim() || !canSearch.value) {
    searchResults.value = []
    isSearching.value = false
    return
  }
  const userId = authStore.user?.id
  if (!userId) {
    searchResults.value = []
    isSearching.value = false
    return
  }
  isSearching.value = true
  let active = true
  const searchTimeout = setTimeout(async () => {
    try {
      const items = await searchGlobalLocal(userId, value, filter)
      if (!active || !canSearch.value) return
      searchResults.value = items
    } catch (error) {
      if (!active) return
      console.error(error)
      searchResults.value = []
    } finally {
      if (active) isSearching.value = false
    }
  }, 300)
  onCleanup(() => {
    active = false
    clearTimeout(searchTimeout)
  })
}, { flush: 'sync' })

const open = () => {
  if (!canSearch.value) return
  query.value = ''
  activeFilter.value = 'ALL'
  isVisible.value = true
  nextTick(() => {
    searchInput.value?.focus()
  })
}

const close = () => {
  isVisible.value = false
}

watch(canSearch, (allowed) => {
  if (allowed) return
  close()
  query.value = ''
}, { flush: 'sync' })

const selectResult = (item: GlobalSearchItem) => {
  if (!isVisible.value || isSearching.value || !searchResults.value.includes(item)) return
  const target = resolveGlobalSearchRoute(item)
  if (!target) return
  close()
  void router.push(target)
}

const handleKeyNav = (e: KeyboardEvent) => {
  if (e.isComposing || !isVisible.value || isSearching.value) return
  const items = flatResults.value
  const resultCount = items.length
  if (resultCount === 0) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    selectedIndex.value = (selectedIndex.value + 1) % resultCount
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    selectedIndex.value = (selectedIndex.value - 1 + resultCount) % resultCount
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const index = selectedIndex.value < 0 ? 0 : selectedIndex.value
    const selected = items[index]
    if (selected) selectResult(selected)
  }
}

const handleKeydown = (e: KeyboardEvent) => {
  if (!canSearch.value) return
  if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
    e.preventDefault()
    if (isVisible.value) {
      close()
    } else {
      open()
    }
  }
}

const openEvent = () => {
  open()
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('open-search-palette', openEvent)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('open-search-palette', openEvent)
})
</script>

<style scoped>
.palette-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  z-index: var(--z-index-modal);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 12vh;
}

.palette-container {
  width: 100%;
  max-width: 640px;
  background: var(--color-bg-secondary);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-xl), 0 0 40px rgba(0, 0, 0, 0.3);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.palette-header {
  display: flex;
  align-items: center;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-subtle);
  gap: 16px;
}

.palette-filters {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--border-subtle);
  overflow-x: auto;
}

.filter-tab {
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  padding: 5px 10px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
  transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast);
}

.filter-tab:hover {
  color: var(--text-primary);
  border-color: var(--border-default);
}

.filter-tab.is-active {
  background: rgba(163, 177, 155, 0.16);
  border-color: var(--text-accent);
  color: var(--text-primary);
}

.search-icon {
  color: var(--text-accent);
}

.palette-input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  font-size: 18px;
  color: var(--text-primary);
  font-family: inherit;
}

.palette-input::placeholder {
  color: var(--text-muted);
}

.close-btn {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border-subtle);
  color: var(--text-muted);
  font-size: 10px;
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.palette-body {
  max-height: 400px;
  overflow-y: auto;
  padding: 12px 0;
}

.result-group {
  margin-bottom: 8px;
}

.group-title {
  padding: 8px 20px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.result-item {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 20px;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.result-item:hover,
.result-item.is-selected {
  background: rgba(163, 177, 155, 0.12);
}

.search-loading, .no-result {
  padding: 24px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}

.search-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.loading-spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid rgba(255,255,255,0.1);
  border-radius: 50%;
  border-top-color: var(--text-accent);
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.result-item .icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 18px;
  color: var(--text-secondary);
  width: 24px;
  text-align: center;
}

.result-item .text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.result-item .title {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.result-item .desc {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-footer {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 20px;
  background: rgba(255, 255, 255, 0.02);
  border-top: 1px solid var(--border-subtle);
}

.hint-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--text-muted);
}

.hint-item kbd {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border-subtle);
  border-radius: 4px;
  padding: 2px 6px;
  font-family: inherit;
}

/* Animations */
.palette-enter-active,
.palette-leave-active {
  transition: opacity 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.palette-enter-active .palette-container,
.palette-leave-active .palette-container {
  transition: transform 0.24s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease;
  will-change: transform, opacity;
}

.palette-enter-from,
.palette-leave-to {
  opacity: 0;
}

.palette-enter-from .palette-container {
  opacity: 0;
  transform: translateY(-12px) scale(0.96);
}

.palette-leave-to .palette-container {
  opacity: 0;
  transform: translateY(-8px) scale(0.98);
}
</style>
