<template>
  <div class="blocks-workspace">
    <div class="blocks-top-bar">
      <div class="blocks-search-wrapper">
        <IconSearch :size="14" :stroke-width="1.8" class="search-icon" />
        <input
          :value="blockSearchQuery"
          class="blocks-search-input"
          :placeholder="t(messages.searchBlocks)"
          @input="handleSearchInput"
        />
        <button
          v-if="blockSearchQuery"
          class="search-clear-btn"
          :title="t(messages.clearSearch)"
          @click="emit('update:blockSearchQuery', '')"
        >
          <IconX :size="12" />
        </button>
      </div>

      <div class="blocks-bar-actions">
        <span class="blocks-count-badge">
          {{ t(messages.resultsCount, { count: filteredBlocks.length }) }}
        </span>
        <button class="blocks-add-btn" @click="emit('openCreateDialog')">
          <IconPlus :size="14" :stroke-width="2.2" class="blocks-add-icon" />
          <span>{{ t(messages.addBlock) }}</span>
        </button>
      </div>
    </div>

    <div class="blocks-grid" v-if="filteredBlocks.length > 0">
      <div
        v-for="block in filteredBlocks"
        :key="block.id"
        class="block-card"
        :class="{ 'is-selected': selectedBlockId === block.id }"
        role="button"
        tabindex="0"
        :aria-label="t(messages.viewNamedBlock, { name: block.title || t(messages.untitledBlock) })"
        @click="emit('blockClick', block)"
        @keydown.enter="emit('blockClick', block)"
      >
        <div class="block-card-header">
          <div class="block-title-row">
            <IconNotes :size="14" :stroke-width="1.8" class="block-title-badge-icon" />
            <h4 class="block-title" :title="block.title">{{ block.title || t(messages.untitledBlock) }}</h4>
            <span v-if="hasConflict(block.id)" class="block-time">{{ t(messages.updateNotSynced) }}</span>
            <span v-else-if="hasPendingUpdate(block.id)" class="block-time">{{ t(messages.pendingSync) }}</span>
          </div>
          <div class="block-card-hover-actions">
            <button
              type="button"
              class="card-action-btn"
              :class="{ 'is-copied': copiedBlockId === block.id }"
              :title="copiedBlockId === block.id ? t(messages.copied) : t(messages.copyBlock)"
              :aria-label="copiedBlockId === block.id ? t(messages.copied) : t(messages.copyBlock)"
              @click.stop="emit('copyBlock', block)"
            >
              <IconCheck v-if="copiedBlockId === block.id" :size="13" :stroke-width="2.2" class="copy-success-icon" />
              <IconCopy v-else :size="13" :stroke-width="1.8" />
            </button>
            <button
              type="button"
              class="card-action-btn danger"
              :title="t(messages.deleteBlock)"
              :aria-label="t(messages.deleteBlock)"
              @click.stop="emit('deleteBlock', block.id, block.version)"
            >
              <IconTrash :size="13" :stroke-width="1.8" />
            </button>
          </div>
        </div>

        <div class="block-card-body">
          <div
            class="block-preview modal-markdown-body"
            v-if="block.content"
            v-html="renderMarkdown(block.content)"
          ></div>
          <p class="block-preview empty" v-else>{{ t(messages.noDetails) }}</p>
        </div>

        <div class="block-footer">
          <div class="block-source-wrapper" v-if="block.source" :title="t(messages.sourceName, { name: block.source })">
            <IconFileText :size="11.5" :stroke-width="1.6" />
            <span class="block-source-text">{{ block.source }}</span>
          </div>
          <span
            v-if="blockReviewStateById[block.id]"
            class="block-review-badge"
            :class="`is-${blockReviewStateById[block.id]}`"
          >
            {{ blockReviewStateLabel(blockReviewStateById[block.id]) }}
          </span>
          <div class="block-time-wrapper" :title="block.time">
            <IconHistory :size="11.5" :stroke-width="1.6" />
            <span>{{ timeAgo(block.time) }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Empty Knowledge Blocks Onboarding -->
    <div class="onboarding-workspace blocks-empty-workspace" v-else>
      <div class="onboarding-header" style="margin-bottom: 28px;">
        <div class="empty-icon-halo">
          <IconNotes :size="36" :stroke-width="1.6" class="empty-halo-svg" />
        </div>
        <h3 style="font-size: 17px; font-weight: 750; color: var(--text-primary); letter-spacing: -0.015em; margin-bottom: 8px;">{{ t(messages.emptyKnowledge) }}</h3>
        <p style="font-size: 13px; color: var(--text-muted); line-height: 1.6;">{{ t(messages.emptyKnowledgeHint) }}</p>
      </div>
      <div class="onboarding-grid" style="max-width: 640px; margin: 0 auto;">
        <div class="onboarding-card" @click="emit('openCreateDialog')">
          <div class="onboarding-card-icon">
            <IconPlus :size="24" :stroke-width="2" />
          </div>
          <div class="onboarding-card-body">
            <h4>{{ t(messages.createBlock) }}</h4>
            <p>{{ t(messages.createBlockHint) }}</p>
            <button class="onboarding-card-btn">{{ t(messages.createManually) }}</button>
          </div>
        </div>
        <div class="onboarding-card" @click="emit('switchToFilesDrawer')">
          <div class="onboarding-card-icon">
            <IconFileText :size="24" :stroke-width="2" />
          </div>
          <div class="onboarding-card-body">
            <h4>{{ t(messages.linkMaterials) }}</h4>
            <p>{{ t(messages.linkMaterialsHint) }}</p>
            <button class="onboarding-card-btn">{{ t(messages.viewMaterials) }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import {
  IconCheck,
  IconCopy,
  IconFileText,
  IconHistory,
  IconNotes,
  IconPlus,
  IconSearch,
  IconTrash,
  IconX,
} from '@tabler/icons-vue'
import { renderMarkdown } from '@/utils/markdown'
import type { KnowledgeBlockModel } from '@/services/domainMappers'
import { messages } from '../workspaceMessages'
import { timeAgo } from '../workspaceTime'

type BlockReviewStateTag = 'learning' | 'due' | 'reviewing' | 'mastered'

defineProps<{
  blockSearchQuery: string
  filteredBlocks: KnowledgeBlockModel[]
  selectedBlockId: string | null
  copiedBlockId: string | null
  blockReviewStateById: Record<string, BlockReviewStateTag>
  blockReviewStateLabel: (tag: BlockReviewStateTag) => string
  hasConflict: (blockId: string) => boolean
  hasPendingUpdate: (blockId: string) => boolean
}>()

const emit = defineEmits<{
  'update:blockSearchQuery': [value: string]
  openCreateDialog: []
  blockClick: [block: KnowledgeBlockModel]
  copyBlock: [block: KnowledgeBlockModel]
  deleteBlock: [id: string, version: number]
  switchToFilesDrawer: []
}>()

const handleSearchInput = (event: Event) => {
  const target = event.target
  if (target instanceof HTMLInputElement) {
    emit('update:blockSearchQuery', target.value)
  }
}
</script>

<style scoped>
/* Blocks Workspace */
.blocks-workspace {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
  padding: 26px 36px 24px;
  background: var(--surface-card);
}

.blocks-top-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 24px;
  flex-shrink: 0;
  gap: 16px;
}

.blocks-search-wrapper {
  position: relative;
  display: flex;
  align-items: center;
  background: var(--surface-subtle);
  border: 1px solid var(--card-border-subtle);
  border-radius: var(--radius-full, 9999px);
  padding: 8px 16px;
  width: 340px;
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
  box-shadow: none;
  box-sizing: border-box;
}

html.dark .blocks-search-wrapper {
  background: var(--surface-subtle);
  border-color: var(--card-border-subtle);
}

.blocks-search-wrapper:focus-within {
  border-color: var(--color-primary-accent);
  background: var(--surface-card);
  box-shadow: 0 0 0 3px rgba(107, 123, 92, 0.14);
}

html.dark .blocks-search-wrapper:focus-within {
  background: #1f1e1c;
  box-shadow: 0 0 0 3.5px rgba(163, 177, 155, 0.22), 0 4px 12px rgba(0, 0, 0, 0.3);
}

.blocks-search-wrapper .search-icon {
  color: var(--text-muted, #7A7A75);
  margin-right: 8px;
  flex-shrink: 0;
  transition: color 0.2s ease;
}

.blocks-search-wrapper:focus-within .search-icon {
  color: var(--color-primary-accent, #8B9A6E);
}

.blocks-search-input {
  background: transparent;
  border: none;
  outline: none;
  font-size: 13px;
  color: var(--text-primary);
  width: 100%;
}

.search-clear-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  padding: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  transition: all 0.15s cubic-bezier(0.16, 1, 0.3, 1);
}

.search-clear-btn:hover {
  color: var(--text-primary);
  transform: scale(1.15);
}

.blocks-bar-actions {
  display: flex;
  align-items: center;
  gap: 14px;
}

.blocks-count-badge {
  display: inline-flex;
  align-items: center;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--color-primary-accent, #8B9A6E);
  background: rgba(139, 154, 110, 0.12);
  border: 1px solid rgba(139, 154, 110, 0.24);
  padding: 3px 12px;
  border-radius: var(--radius-full, 9999px);
  box-shadow: 0 1px 3px rgba(139, 154, 110, 0.08);
}

html.dark .blocks-count-badge {
  color: #B4C4AA;
  background: rgba(163, 177, 155, 0.14);
  border-color: rgba(163, 177, 155, 0.26);
}

.blocks-add-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--btn-primary-bg, linear-gradient(135deg, #9EAD80 0%, #8B9A6E 100%));
  border: none;
  font-size: 12.5px;
  font-weight: 650;
  color: #FFFFFF;
  cursor: pointer;
  padding: 7px 18px;
  border-radius: var(--radius-full, 9999px);
  box-shadow: 0 2px 10px -1px rgba(139, 154, 110, 0.35);
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.blocks-add-btn .blocks-add-icon {
  transition: transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.blocks-add-btn:hover {
  transform: translateY(-1.5px);
  box-shadow: 0 4px 14px -1px rgba(139, 154, 110, 0.45);
  color: #FFFFFF;
}

.blocks-add-btn:hover .blocks-add-icon {
  transform: rotate(90deg) scale(1.1);
}

.blocks-add-btn:active {
  transform: scale(0.95);
}

.blocks-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  grid-auto-rows: 196px;
  gap: 20px;
  align-content: start;
  padding: 4px 2px 28px 2px;
}
.blocks-grid::-webkit-scrollbar {
  display: none;
}

.block-card {
  position: relative;
  background: var(--canvas-bg);
  border-radius: 16px;
  padding: 16px 18px 14px 18px;
  cursor: pointer;
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
  display: flex;
  flex-direction: column;
  height: 190px;
  box-sizing: border-box;
  flex-shrink: 0;
  border: 1px solid var(--card-border-subtle);
  box-shadow: none;
  overflow: hidden;
}

html.dark .block-card {
  background: #292825;
  border-color: var(--card-border-subtle);
  box-shadow: none;
}

.block-card.is-selected {
  border-color: var(--color-primary-accent);
  box-shadow: 0 0 0 1.5px var(--color-primary-accent), var(--card-shadow-minimal);
}

html.dark .block-card.is-selected {
  border-color: rgba(163, 177, 155, 0.7);
  box-shadow: 0 0 0 1.5px rgba(163, 177, 155, 0.7), var(--card-shadow-minimal);
}

.block-card:hover {
  transform: translateY(-2px);
  background: var(--surface-card);
  border-color: rgba(107, 123, 92, 0.38);
  box-shadow: var(--card-shadow-hover);
  z-index: 2;
}

html.dark .block-card:hover {
  background: #2E2D2A;
  border-color: rgba(163, 177, 155, 0.45);
  box-shadow: var(--card-shadow-hover);
}

.block-card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
  flex-shrink: 0;
}

.block-title-row {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  flex: 1;
  min-width: 0;
}

.block-title-badge-icon {
  color: var(--text-muted, #7A7A75);
  margin-top: 2px;
  flex-shrink: 0;
  transition: color 0.2s ease, transform 0.2s ease;
}

.block-card:hover .block-title-badge-icon {
  color: var(--color-primary-accent, #8B9A6E);
  transform: scale(1.1);
}

.block-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--text-primary, #1C1C1A);
  margin: 0;
  line-height: 1.35;
  letter-spacing: -0.015em;
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
  transition: color 0.2s ease;
}

.block-card:hover .block-title {
  color: var(--color-primary-accent, #8B9A6E);
}

html.dark .block-card:hover .block-title {
  color: #B4C4AA;
}

html.dark .block-title {
  color: var(--text-primary, #E6DFD8);
}

.block-card-hover-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  opacity: 0;
  transform: translateX(4px);
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  flex-shrink: 0;
}

.block-card:hover .block-card-hover-actions {
  opacity: 1;
  transform: translateX(0);
}

.card-action-btn {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 0.5px solid rgba(0, 0, 0, 0.06);
  background: rgba(0, 0, 0, 0.04);
  color: var(--text-secondary, #7A7A75);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

html.dark .card-action-btn {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.08);
  color: #9E9B95;
}

.card-action-btn:hover {
  background: var(--color-primary-accent, #8B9A6E);
  color: #FFFFFF;
  border-color: var(--color-primary-accent, #8B9A6E);
  transform: scale(1.08);
}

.card-action-btn:active {
  transform: scale(0.92);
}

.card-action-btn.is-copied {
  background: rgba(139, 154, 110, 0.18) !important;
  color: var(--color-primary-accent, #8B9A6E) !important;
  border-color: var(--color-primary-accent, #8B9A6E) !important;
}

.copy-success-icon {
  animation: check-bounce 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes check-bounce {
  0% { transform: scale(0.6); }
  60% { transform: scale(1.2); }
  100% { transform: scale(1); }
}

.card-action-btn.danger:hover {
  background: #D14343;
  color: #FFFFFF;
  border-color: #D14343;
}

.block-card-body {
  flex: 1;
  min-height: 0;
  margin-bottom: 8px;
  overflow: hidden;
  position: relative;
}

.block-preview {
  font-size: 13px;
  color: var(--text-secondary, #4A4A45);
  line-height: 1.62;
  margin: 0;
  height: 100%;
  overflow: hidden;
  word-break: break-word;
  position: relative;
  -webkit-mask-image: linear-gradient(to bottom, black 65%, transparent 100%);
  mask-image: linear-gradient(to bottom, black 65%, transparent 100%);
}

.block-preview.empty {
  color: var(--text-muted);
  font-style: italic;
  -webkit-mask-image: none;
  mask-image: none;
}

.block-preview :deep(p) {
  margin: 0 0 4px 0;
}

.block-preview :deep(p:last-child) {
  margin-bottom: 0;
}

.block-preview :deep(strong) {
  color: var(--text-primary);
  font-weight: 650;
}

.block-preview :deep(code) {
  font-family: inherit;
  font-size: 12px;
  padding: 1.5px 5px;
  border-radius: 4px;
  background: rgba(139, 154, 110, 0.10);
  color: var(--color-primary-accent, #8B9A6E);
}

.block-preview :deep(.katex-display-wrapper) {
  margin: 4px 0;
  padding: 2px 6px;
  background: rgba(139, 154, 110, 0.08);
  border-radius: 4px;
  text-align: left;
}

html.dark .block-preview :deep(.katex-display-wrapper) {
  background: rgba(139, 154, 110, 0.12);
}

.block-preview :deep(.katex) {
  font-size: 1.02em;
  line-height: 1.2;
}

html.dark .block-preview {
  color: var(--text-secondary, #C5BDB5);
}

.block-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text-muted, #7A7A75);
  padding-top: 8px;
  border-top: 0.5px solid var(--border-subtle, rgba(0, 0, 0, 0.04));
  gap: 12px;
  flex-shrink: 0;
  margin-top: auto;
}

.block-source-wrapper,
.block-time-wrapper {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.block-source-wrapper {
  flex: 1;
  min-width: 0;
  background: transparent;
  padding: 0;
  transition: color 0.18s ease;
}

.block-card:hover .block-source-wrapper {
  color: var(--text-secondary, #4A4A45);
}

html.dark .block-card:hover .block-source-wrapper {
  color: var(--text-secondary, #C5BDB5);
}

.block-source-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-icon-halo {
  width: 76px;
  height: 76px;
  border-radius: 50%;
  background: rgba(139, 154, 110, 0.10);
  border: 0.5px solid rgba(139, 154, 110, 0.22);
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 16px;
  color: var(--color-primary-accent, #8B9A6E);
  box-shadow: 0 8px 24px -4px rgba(139, 154, 110, 0.20), inset 0 2px 6px rgba(255, 255, 255, 0.5);
}

html.dark .empty-icon-halo {
  background: rgba(163, 177, 155, 0.12);
  border-color: rgba(163, 177, 155, 0.24);
  color: #B4C4AA;
  box-shadow: 0 8px 24px -4px rgba(0, 0, 0, 0.4), inset 0 2px 6px rgba(255, 255, 255, 0.05);
}

.onboarding-workspace {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 32px;
  overflow-y: auto;
  text-align: center;
  background: var(--surface-card);
}

.onboarding-header {
  margin-bottom: 44px;
  max-width: 640px;
}

.onboarding-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 20px;
  width: 100%;
  max-width: 840px;
  margin-top: 10px;
}

.onboarding-card {
  background: var(--canvas-bg);
  border: 1px solid var(--card-border-subtle);
  border-radius: 16px;
  padding: 26px 24px;
  cursor: pointer;
  transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  box-shadow: var(--card-shadow-minimal);
}

html.dark .onboarding-card {
  background: #292825;
  border-color: var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
}

.onboarding-card:hover {
  transform: translateY(-2.5px);
  background: var(--surface-card);
  border-color: rgba(107, 123, 92, 0.38);
  box-shadow: var(--card-shadow-hover);
}

html.dark .onboarding-card:hover {
  background: #2E2D2A;
}

.onboarding-card-icon {
  font-size: 28px;
  width: 56px;
  height: 56px;
  background: rgba(139, 154, 110, 0.12);
  border: 1px solid rgba(139, 154, 110, 0.24);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-primary-accent, #8B9A6E);
  box-shadow: 0 4px 12px -2px rgba(139, 154, 110, 0.2);
  transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
}

.onboarding-card:hover .onboarding-card-icon {
  transform: scale(1.08) rotate(3deg);
  background: rgba(139, 154, 110, 0.18);
}

.onboarding-card-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  flex: 1;
}

.onboarding-card-body h4 {
  font-size: 15.5px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
  letter-spacing: -0.015em;
}

.onboarding-card-body p {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.6;
  margin: 0;
}

.onboarding-card-btn {
  margin-top: auto;
  background: rgba(139, 154, 110, 0.12);
  border: 1px solid rgba(139, 154, 110, 0.25);
  color: var(--color-primary-accent, #8B9A6E);
  font-size: 12px;
  font-weight: 650;
  padding: 7px 20px;
  border-radius: var(--radius-full, 9999px);
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.onboarding-card:hover .onboarding-card-btn {
  background: var(--btn-primary-bg, linear-gradient(135deg, #9EAD80 0%, #8B9A6E 100%));
  color: #FFFFFF;
  border-color: transparent;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.35);
  transform: translateY(-1px);
}

.onboarding-card-btn:active {
  transform: scale(0.95);
}

.block-review-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: rgba(139, 154, 110, 0.12);
  color: var(--color-sage-dark, #5c6b44);
}

.block-review-badge.is-learning {
  background: rgba(179, 192, 207, 0.24);
  color: var(--text-secondary);
}

.block-review-badge.is-due {
  background: color-mix(in srgb, var(--color-warning, #d9822b) 15%, transparent);
  color: #b45d14;
}

.block-review-badge.is-mastered {
  background: rgba(139, 154, 110, 0.18);
  color: var(--color-sage-dark, #4f6038);
}

html.dark .block-review-badge {
  color: #b8cca9;
}
</style>
