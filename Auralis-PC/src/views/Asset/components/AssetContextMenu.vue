<template>
  <Teleport to="body">
    <div
      v-if="contextMenu"
      :ref="bindContextMenuElement"
      class="ctx-menu"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      role="menu"
      @click.stop
      @contextmenu.prevent
    >
      <!-- Single file menu -->
      <template v-if="contextMenu.kind === 'file'">
        <button type="button" class="ctx-item" @click="emit('previewFile', contextMenu.file)">
          <IconEye :size="14" />
          <span>{{ t({ 'zh-CN': '打开预览', en: 'Open preview', ja: 'プレビューを開く' }) }}</span>
        </button>
        <button type="button" class="ctx-item" @click="emit('openFileWorkspace', contextMenu.file)">
          <IconArrowUpRight :size="14" />
          <span>{{ t({ 'zh-CN': '在工作区打开', en: 'Open in workspace', ja: 'ワークスペースで開く' }) }}</span>
        </button>
        <button type="button" class="ctx-item" :disabled="isExporting" @click="emit('exportItems', [wrapFileItem(contextMenu.file)])">
          <IconDownload :size="14" />
          <span>{{ t({ 'zh-CN': '导出原文件', en: 'Export original file', ja: '元のファイルを書き出す' }) }}</span>
        </button>

        <div
          class="ctx-submenu-anchor"
          @mouseenter="emit('update:showMoveSubmenu', true)"
          @mouseleave="emit('update:showMoveSubmenu', false)"
        >
          <button
            type="button"
            class="ctx-item has-submenu"
            @click="emit('update:showMoveSubmenu', !showMoveSubmenu)"
          >
            <IconFolderSymlink :size="14" />
            <span>{{ t({ 'zh-CN': '移动到学科', en: 'Move to subject', ja: '科目へ移動' }) }}</span>
            <IconChevronRight :size="13" class="ctx-arrow" />
          </button>

          <div
            v-if="showMoveSubmenu"
            class="ctx-submenu"
            :class="{ 'flip-left': submenuFlipLeft }"
          >
            <button
              v-for="subject in getMoveTargetsForItems([wrapFileItem(contextMenu.file)])"
              :key="subject.id"
              type="button"
              class="ctx-item"
              :disabled="isMoving"
              @click="emit('moveItems', [`file:${contextMenu.file.id}`], subject.id)"
            >
              <span class="ctx-subject-name">{{ subject.name }}</span>
            </button>
            <div v-if="getMoveTargetsForItems([wrapFileItem(contextMenu.file)]).length === 0" class="ctx-empty">
              {{ t({ 'zh-CN': '暂无其他学科', en: 'No other subjects', ja: '他の科目がありません' }) }}
            </div>
          </div>
        </div>

        <button
          type="button"
          class="ctx-item"
          @click="emit('rename', { kind: 'file', id: contextMenu.file.id, title: contextMenu.file.name })"
        >
          <IconEdit :size="14" />
          <span>{{ t({ 'zh-CN': '重命名', en: 'Rename', ja: '名前を変更' }) }}</span>
        </button>
        <button
          v-if="canReparseFile(contextMenu.file)"
          type="button"
          class="ctx-item"
          :disabled="reparsingSourceIds.has(contextMenu.file.id)"
          @click="emit('reparse', contextMenu.file)"
        >
          <IconRefresh :size="14" />
          <span>{{ t({ 'zh-CN': '重新解析', en: 'Reprocess', ja: '再解析' }) }}</span>
        </button>
        <div class="ctx-divider" />
        <button type="button" class="ctx-item is-danger" @click="emit('requestDelete', [wrapFileItem(contextMenu.file)])">
          <IconTrash :size="14" />
          <span>{{ t({ 'zh-CN': '删除', en: 'Delete', ja: '削除' }) }}</span>
        </button>
      </template>

      <!-- Single MD note menu -->
      <template v-else-if="contextMenu.kind === 'note'">
        <button type="button" class="ctx-item" @click="emit('previewNote', contextMenu.note)">
          <IconEye :size="14" />
          <span>{{ t({ 'zh-CN': '打开预览', en: 'Open preview', ja: 'プレビューを開く' }) }}</span>
        </button>
        <button type="button" class="ctx-item" @click="emit('openNoteWorkspace', contextMenu.note)">
          <IconArrowUpRight :size="14" />
          <span>{{ t({ 'zh-CN': '在工作区打开', en: 'Open in workspace', ja: 'ワークスペースで開く' }) }}</span>
        </button>
        <button type="button" class="ctx-item" :disabled="isExporting" @click="emit('exportItems', [wrapNoteItem(contextMenu.note)])">
          <IconDownload :size="14" />
          <span>{{ t({ 'zh-CN': '导出 .md 文件', en: 'Export .md file', ja: '.md ファイルを書き出す' }) }}</span>
        </button>

        <div
          v-if="contextMenu.note.noteKind === 'STANDALONE'"
          class="ctx-submenu-anchor"
          @mouseenter="emit('update:showMoveSubmenu', true)"
          @mouseleave="emit('update:showMoveSubmenu', false)"
        >
          <button
            type="button"
            class="ctx-item has-submenu"
            @click="emit('update:showMoveSubmenu', !showMoveSubmenu)"
          >
            <IconFolderSymlink :size="14" />
            <span>{{ t({ 'zh-CN': '移动到学科', en: 'Move to subject', ja: '科目へ移動' }) }}</span>
            <IconChevronRight :size="13" class="ctx-arrow" />
          </button>

          <div
            v-if="showMoveSubmenu"
            class="ctx-submenu"
            :class="{ 'flip-left': submenuFlipLeft }"
          >
            <button
              v-for="subject in getMoveTargetsForItems([wrapNoteItem(contextMenu.note)])"
              :key="subject.id"
              type="button"
              class="ctx-item"
              :disabled="isMoving"
              @click="emit('moveItems', [`note:${contextMenu.note.id}`], subject.id)"
            >
              <span class="ctx-subject-name">{{ subject.name }}</span>
            </button>
            <div v-if="getMoveTargetsForItems([wrapNoteItem(contextMenu.note)]).length === 0" class="ctx-empty">
              {{ t({ 'zh-CN': '暂无其他学科', en: 'No other subjects', ja: '他の科目がありません' }) }}
            </div>
          </div>
        </div>

        <button
          type="button"
          class="ctx-item"
          @click="emit('rename', { kind: 'note', id: contextMenu.note.id, title: contextMenu.note.title })"
        >
          <IconEdit :size="14" />
          <span>{{ t({ 'zh-CN': '重命名', en: 'Rename', ja: '名前を変更' }) }}</span>
        </button>
        <div class="ctx-divider" />
        <button type="button" class="ctx-item is-danger" @click="emit('requestDelete', [wrapNoteItem(contextMenu.note)])">
          <IconTrash :size="14" />
          <span>{{ t({ 'zh-CN': '删除', en: 'Delete', ja: '削除' }) }}</span>
        </button>
      </template>

      <!-- Batch multi-item menu -->
      <template v-else-if="contextMenu.kind === 'batch'">
        <div class="ctx-header">{{ t({ 'zh-CN': '已选中 {count} 项', en: '{count} selected', ja: '{count} 件選択中' }, { count: contextMenu.items.length }) }}</div>
        <button type="button" class="ctx-item" :disabled="isExporting" @click="emit('exportItems', contextMenu.items)">
          <IconDownload :size="14" />
          <span>{{ t({ 'zh-CN': '批量导出', en: 'Export selected', ja: '一括書き出し' }) }}</span>
        </button>

        <div
          v-if="getMovableItems(contextMenu.items).length > 0"
          class="ctx-submenu-anchor"
          @mouseenter="emit('update:showMoveSubmenu', true)"
          @mouseleave="emit('update:showMoveSubmenu', false)"
        >
          <button
            type="button"
            class="ctx-item has-submenu"
            @click="emit('update:showMoveSubmenu', !showMoveSubmenu)"
          >
            <IconFolderSymlink :size="14" />
            <span>{{ t({ 'zh-CN': '批量移动学科', en: 'Move selected to subject', ja: '選択項目を科目へ移動' }) }}</span>
            <IconChevronRight :size="13" class="ctx-arrow" />
          </button>

          <div
            v-if="showMoveSubmenu"
            class="ctx-submenu"
            :class="{ 'flip-left': submenuFlipLeft }"
          >
            <button
              v-for="subject in getMoveTargetsForItems(getMovableItems(contextMenu.items))"
              :key="subject.id"
              type="button"
              class="ctx-item"
              :disabled="isMoving"
              @click="emit('moveItems', contextMenu.items.map(item => item.key), subject.id)"
            >
              <span class="ctx-subject-name">{{ subject.name }}</span>
            </button>
            <div v-if="getMoveTargetsForItems(getMovableItems(contextMenu.items)).length === 0" class="ctx-empty">
              {{ t({ 'zh-CN': '暂无可移动目标学科', en: 'No target subjects available', ja: '移動先の科目がありません' }) }}
            </div>
          </div>
        </div>

        <div class="ctx-divider" />
        <button type="button" class="ctx-item is-danger" @click="emit('requestDelete', contextMenu.items)">
          <IconTrash :size="14" />
          <span>{{ t({ 'zh-CN': '批量删除', en: 'Delete selected', ja: '一括削除' }) }}</span>
        </button>
      </template>

      <!-- Subject folder menu -->
      <template v-else-if="contextMenu.kind === 'folder'">
        <button type="button" class="ctx-item" @click="emit('enterFolder', contextMenu.subject.id)">
          <IconFolderOpen :size="14" />
          <span>{{ t({ 'zh-CN': '打开文件夹', en: 'Open folder', ja: 'フォルダを開く' }) }}</span>
        </button>
        <button type="button" class="ctx-item" @click="emit('enterSubjectWorkspace', contextMenu.subject.id)">
          <IconArrowUpRight :size="14" />
          <span>{{ t({ 'zh-CN': '进入工作区', en: 'Open workspace', ja: 'ワークスペースへ' }) }}</span>
        </button>
        <button type="button" class="ctx-item" :disabled="isUploading" @click="emit('importToSubject', contextMenu.subject.id)">
          <IconPlus :size="14" />
          <span>{{ t({ 'zh-CN': '导入到此学科', en: 'Import to this subject', ja: 'この科目に取り込む' }) }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { t } from '@/i18n'
import {
  IconArrowUpRight,
  IconChevronRight,
  IconDownload,
  IconEdit,
  IconEye,
  IconFolderOpen,
  IconFolderSymlink,
  IconPlus,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-vue'
import { wrapFileItem, wrapNoteItem } from '../assetFormatters'
import type {
  ContextMenuState,
  ExplorerItem,
  NoteItemModel,
  SourceFileModel,
  SubjectModel,
} from '../assetTypes'

const props = defineProps<{
  contextMenu: ContextMenuState | null
  showMoveSubmenu: boolean
  submenuFlipLeft: boolean
  isExporting: boolean
  isMoving: boolean
  isUploading: boolean
  reparsingSourceIds: Set<string>
  canReparseFile: (file: SourceFileModel) => boolean
  getMovableItems: (items: ExplorerItem[]) => ExplorerItem[]
  getMoveTargetsForItems: (items: ExplorerItem[]) => SubjectModel[]
  bindContextMenu: (el: HTMLElement | null) => void
}>()

const emit = defineEmits<{
  'update:showMoveSubmenu': [value: boolean]
  previewFile: [file: SourceFileModel]
  previewNote: [note: NoteItemModel]
  openFileWorkspace: [file: SourceFileModel]
  openNoteWorkspace: [note: NoteItemModel]
  exportItems: [items: ExplorerItem[]]
  moveItems: [keys: string[], targetSubjectId: string]
  rename: [target: { kind: 'file' | 'note'; id: string; title: string }]
  reparse: [file: SourceFileModel]
  requestDelete: [items: ExplorerItem[]]
  enterFolder: [subjectId: string]
  enterSubjectWorkspace: [subjectId: string]
  importToSubject: [subjectId: string]
}>()

const bindContextMenuElement = (el: Element | ComponentPublicInstance | null) => {
  props.bindContextMenu(el instanceof HTMLElement ? el : null)
}
</script>

<style scoped>
.ctx-menu {
  position: fixed;
  z-index: var(--z-index-dropdown, 1000);
  min-width: 176px;
  padding: 5px;
  border-radius: 10px;
  background: #FFFFFF;
  border: 1px solid rgba(17, 17, 15, 0.1);
  box-shadow: 0 10px 28px rgba(17, 17, 15, 0.14);
  color: #1A1A18;
}

html.dark .ctx-menu {
  background: #242320;
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: #E5E5E0;
}

.ctx-header {
  padding: 6px 10px;
  font-size: 11.5px;
  font-weight: 600;
  color: #686862;
}

html.dark .ctx-header {
  color: #9B9A93;
}

.ctx-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.ctx-item:hover {
  background: #ECEAE4;
}

html.dark .ctx-item:hover {
  background: #31302C;
}

.ctx-item.has-submenu {
  justify-content: flex-start;
}

.ctx-arrow {
  margin-left: auto;
  opacity: 0.65;
}

.ctx-item.is-danger {
  color: #B91C1C;
}

html.dark .ctx-item.is-danger {
  color: #F87171;
}

.ctx-divider {
  height: 1px;
  margin: 4px 6px;
  background: rgba(17, 17, 15, 0.08);
}

html.dark .ctx-divider {
  background: rgba(255, 255, 255, 0.09);
}

.ctx-submenu-anchor {
  position: relative;
}

.ctx-submenu {
  position: absolute;
  top: -5px;
  left: calc(100% + 4px);
  min-width: 168px;
  max-height: 240px;
  overflow-y: auto;
  padding: 5px;
  border-radius: 10px;
  background: #FFFFFF;
  border: 1px solid rgba(17, 17, 15, 0.1);
  box-shadow: 0 10px 28px rgba(17, 17, 15, 0.14);
}

.ctx-submenu.flip-left {
  left: auto;
  right: calc(100% + 4px);
}

html.dark .ctx-submenu {
  background: #242320;
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
}

.ctx-subject-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ctx-empty {
  padding: 8px 10px;
  font-size: 12px;
  color: #9B9A93;
}
</style>
