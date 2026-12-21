<template>
  <aside class="asset-sidebar" :aria-label="t({ 'zh-CN': '资料库导航', en: 'Library navigation', ja: 'ライブラリナビゲーション' })">
    <div class="sidebar-scroll">
      <button
        type="button"
        class="nav-row"
        :class="{ 'is-active': activeNav.kind === 'all' }"
        @click="emit('navigateAll')"
      >
        <span class="nav-row-leading">
          <IconFiles :size="16" :stroke-width="1.9" />
          <span class="nav-label">{{ t({ 'zh-CN': '全部资料', en: 'All materials', ja: 'すべての資料' }) }}</span>
        </span>
        <span class="nav-count">{{ totalItemCount }}</span>
      </button>

      <div class="sidebar-section-title">{{ t({ 'zh-CN': '学科文件夹', en: 'Subject folders', ja: '科目フォルダ' }) }}</div>

      <div class="subject-nav-list">
        <button
          v-for="subject in orderedSubjects"
          :key="subject.id"
          type="button"
          class="nav-row"
          :class="{
            'is-active': activeNav.kind === 'subject' && activeNav.subjectId === subject.id,
            'is-drop-target': dragOverSubjectId === subject.id,
          }"
          @click="emit('enterSubject', subject.id)"
          @contextmenu.prevent.stop="emit('openFolderContextMenu', $event, subject)"
          @dragover.prevent="emit('subjectDragOver', $event, subject.id)"
          @dragleave="emit('subjectDragLeave', subject.id)"
          @drop.prevent.stop="emit('dropOnSubject', $event, subject.id)"
        >
          <span class="nav-row-leading">
            <component :is="getSubjectIconComponent(subject.icon)" :size="16" :stroke-width="1.9" />
            <span class="nav-label" :title="subject.name">{{ subject.name }}</span>
          </span>
          <span class="nav-count">{{ subjectSortStats.get(subject.id)?.totalCount || 0 }}</span>
        </button>
      </div>
    </div>

    <div class="sidebar-footer">
      <button
        :ref="bindQueueTriggerElement"
        type="button"
        class="queue-entry-btn"
        :class="{
          'is-active': isQueueDrawerOpen,
          'has-failed': queueStats.failed > 0,
        }"
        :aria-expanded="isQueueDrawerOpen"
        aria-controls="asset-queue-drawer"
        @click="emit('toggleQueueDrawer')"
      >
        <span class="nav-row-leading">
          <IconActivity :size="16" :stroke-width="1.9" />
          <span class="nav-label">{{ t({ 'zh-CN': '文件解析队列', en: 'Processing queue', ja: '処理キュー' }) }}</span>
        </span>
        <span class="queue-entry-trailing">
          <span
            v-if="queueStats.total > 0"
            class="queue-badge"
            :class="{ 'is-failed': queueStats.failed > 0 }"
          >
            {{ queueStats.total }}
          </span>
          <IconChevronDown
            :size="14"
            :stroke-width="2"
            class="queue-chevron"
            :class="{ 'is-open': isQueueDrawerOpen }"
          />
        </span>
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { t } from '@/i18n'
import { IconActivity, IconChevronDown, IconFiles } from '@tabler/icons-vue'
import { getSubjectIconComponent } from '@/utils/subjectIcon'
import type { NavState, SubjectModel, SubjectSortStats } from '../assetTypes'

const props = defineProps<{
  activeNav: NavState
  totalItemCount: number
  orderedSubjects: SubjectModel[]
  subjectSortStats: Map<string, SubjectSortStats>
  dragOverSubjectId: string | null
  isQueueDrawerOpen: boolean
  queueStats: { active: number; failed: number; total: number }
  bindQueueTrigger: (el: HTMLElement | null) => void
}>()

const emit = defineEmits<{
  navigateAll: []
  enterSubject: [subjectId: string]
  openFolderContextMenu: [event: MouseEvent, subject: SubjectModel]
  subjectDragOver: [event: DragEvent, subjectId: string]
  subjectDragLeave: [subjectId: string]
  dropOnSubject: [event: DragEvent, subjectId: string]
  toggleQueueDrawer: []
}>()

const bindQueueTriggerElement = (el: Element | ComponentPublicInstance | null) => {
  props.bindQueueTrigger(el instanceof HTMLElement ? el : null)
}
</script>

<style scoped>
.asset-sidebar {
  width: 228px;
  flex: none;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: var(--asset-surface);
  border-right: 1px solid var(--asset-border);
  min-height: 0;
}

.sidebar-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 10px;
}

.sidebar-section-title {
  margin: 14px 10px 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--asset-text-muted);
}

.subject-nav-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--asset-text);
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.nav-row:hover {
  background: var(--asset-hover);
}

.nav-row.is-active {
  background: var(--asset-accent-soft);
  color: var(--asset-accent);
  font-weight: 600;
}

.nav-row.is-drop-target {
  background: var(--asset-accent-soft);
  border-color: var(--asset-accent);
}

.nav-row-leading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.nav-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-count {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--asset-text-muted);
  flex-shrink: 0;
}

.sidebar-footer {
  flex: none;
  padding: 10px;
  border-top: 1px solid var(--asset-border);
}

.queue-entry-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 9px;
  border: 1px solid var(--asset-border);
  background: var(--asset-surface-muted);
  color: var(--asset-text);
  font-size: 13px;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.queue-entry-btn:hover {
  background: var(--asset-hover);
}

.queue-entry-btn.is-active {
  background: var(--asset-accent-soft);
  border-color: var(--asset-accent-ring);
  color: var(--asset-accent);
  font-weight: 600;
}

.queue-entry-trailing {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.queue-chevron {
  color: var(--asset-text-muted);
  transform: rotate(180deg);
  transition: transform 0.18s ease, color 0.15s ease;
}

.queue-chevron.is-open {
  transform: rotate(0deg);
  color: var(--asset-accent);
}

@media (max-width: 960px) {
  .asset-sidebar {
    width: 176px;
  }
}
</style>
