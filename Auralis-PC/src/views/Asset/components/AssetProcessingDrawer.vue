<template>
  <Transition name="queue-drawer-slide">
    <aside
      v-if="isQueueDrawerOpen"
      id="asset-queue-drawer"
      :ref="bindQueueDrawerElement"
      class="queue-floating-drawer"
      :aria-label="t({ 'zh-CN': '文件解析队列', en: 'Processing queue', ja: '処理キュー' })"
    >
      <header class="queue-drawer-head">
        <div class="queue-drawer-title-group">
          <IconActivity :size="15" :stroke-width="2" />
          <span class="queue-drawer-title">{{ t({ 'zh-CN': '文件解析队列', en: 'Processing queue', ja: '処理キュー' }) }}</span>
          <span
            v-if="queueStats.total > 0"
            class="queue-badge"
            :class="{ 'is-failed': queueStats.failed > 0 }"
          >
            {{ queueStats.total }}
          </span>
        </div>
        <div class="queue-drawer-actions">
          <button
            type="button"
            class="queue-drawer-icon-btn"
            :title="t({ 'zh-CN': '刷新解析进度', en: 'Refresh progress', ja: '進捗を更新' })"
            :aria-label="t({ 'zh-CN': '刷新解析进度', en: 'Refresh progress', ja: '進捗を更新' })"
            :disabled="isRefreshingQueue || docLoading || !isRuntimeAvailable"
            @click="emit('refresh')"
          >
            <IconRefresh
              :size="14"
              :stroke-width="2"
              :class="{ 'is-spinning': isRefreshingQueue || docLoading }"
            />
          </button>
          <button
            type="button"
            class="queue-drawer-icon-btn"
            :title="t({ 'zh-CN': '收起解析队列', en: 'Collapse queue', ja: 'キューを閉じる' })"
            :aria-label="t({ 'zh-CN': '关闭文件解析队列', en: 'Close processing queue', ja: '処理キューを閉じる' })"
            @click="emit('close')"
          >
            <IconX :size="14" :stroke-width="2" />
          </button>
        </div>
      </header>
      <div class="queue-drawer-body">
        <DocumentProcessingCenter hide-header />
      </div>
    </aside>
  </Transition>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { t } from '@/i18n'
import { IconActivity, IconRefresh, IconX } from '@tabler/icons-vue'
import DocumentProcessingCenter from '@/components/documentProcessing/DocumentProcessingCenter.vue'

const props = defineProps<{
  isQueueDrawerOpen: boolean
  isRefreshingQueue: boolean
  docLoading: boolean
  isRuntimeAvailable: boolean
  queueStats: { active: number; failed: number; total: number }
  bindQueueDrawer: (el: HTMLElement | null) => void
}>()

const emit = defineEmits<{
  refresh: []
  close: []
}>()

const bindQueueDrawerElement = (el: Element | ComponentPublicInstance | null) => {
  props.bindQueueDrawer(el instanceof HTMLElement ? el : null)
}
</script>

<style scoped>
.queue-floating-drawer {
  position: absolute;
  left: 10px;
  bottom: 62px;
  z-index: 40;
  width: 400px;
  max-width: calc(100% - 20px);
  max-height: min(460px, calc(100% - 76px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 14px;
  background: var(--asset-surface);
  border: 1px solid rgba(17, 17, 15, 0.1);
  box-shadow: 0 14px 36px rgba(17, 17, 15, 0.14);
}

html.dark .queue-floating-drawer {
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
}

.queue-drawer-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 14px;
  border-bottom: 1px solid var(--asset-border);
}

.queue-drawer-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--asset-text);
}

.queue-drawer-title {
  font-size: 13px;
  font-weight: 600;
}

.queue-drawer-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.queue-drawer-icon-btn {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  border: 1px solid var(--asset-border);
  background: transparent;
  color: var(--asset-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
}

.queue-drawer-icon-btn:hover:not(:disabled) {
  background: var(--asset-hover);
  color: var(--asset-text);
}

.queue-drawer-icon-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.queue-drawer-icon-btn .is-spinning {
  animation: queue-spin 0.85s linear infinite;
}

@keyframes queue-spin {
  to {
    transform: rotate(360deg);
  }
}

.queue-drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.queue-drawer-body :deep(.processing-center),
html.dark .queue-drawer-body :deep(.processing-center) {
  padding: 12px 14px 14px;
  border: none;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.queue-drawer-slide-enter-active,
.queue-drawer-slide-leave-active {
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease;
}

.queue-drawer-slide-enter-from,
.queue-drawer-slide-leave-to {
  transform: translateY(14px);
  opacity: 0;
}

@media (max-width: 960px) {
  .queue-floating-drawer {
    left: 8px;
    bottom: 58px;
    width: calc(100% - 16px);
  }
}
</style>
