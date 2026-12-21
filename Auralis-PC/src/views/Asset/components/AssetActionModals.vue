<template>
  <!-- Rename Modal -->
  <ModalShell
    :model-value="showRenameModal"
    :title="renameTarget?.kind === 'note' ? t({ 'zh-CN': '重命名笔记', en: 'Rename note', ja: 'ノートの名前を変更' }) : t({ 'zh-CN': '重命名文件', en: 'Rename file', ja: 'ファイル名を変更' })"
    size="sm"
    :prevent-close="isRenaming"
    @update:model-value="emit('update:showRenameModal', $event)"
  >
    <form id="asset-rename-form" class="dialog-form" @submit.prevent="emit('submitRename')">
      <label class="dialog-label" for="asset-rename-input">
        {{ renameTarget?.kind === 'note' ? t({ 'zh-CN': '笔记标题', en: 'Note title', ja: 'ノートタイトル' }) : t({ 'zh-CN': '文件名称', en: 'File name', ja: 'ファイル名' }) }}
      </label>
      <input
        id="asset-rename-input"
        :ref="bindRenameInputElement"
        :value="renameDraft"
        type="text"
        maxlength="240"
        class="dialog-input"
        :placeholder="renameTarget?.kind === 'note' ? t({ 'zh-CN': '请输入新的笔记标题', en: 'Enter new note title', ja: '新しいノートタイトルを入力' }) : t({ 'zh-CN': '请输入新的文件名称', en: 'Enter new file name', ja: '新しいファイル名を入力' })"
        :disabled="isRenaming"
        @input="handleRenameInput"
        @keydown.enter.prevent="emit('submitRename')"
      />
    </form>
    <template #footer>
      <div class="dialog-footer">
        <button
          type="button"
          class="secondary-btn"
          :disabled="isRenaming"
          @click="emit('update:showRenameModal', false)"
        >
          {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }) }}
        </button>
        <button
          type="submit"
          form="asset-rename-form"
          class="import-btn"
          :disabled="isRenaming || !renameDraft.trim()"
        >
          {{ isRenaming ? t({ 'zh-CN': '保存中...', en: 'Saving…', ja: '保存中…' }) : t({ 'zh-CN': '保存名称', en: 'Save', ja: '保存' }) }}
        </button>
      </div>
    </template>
  </ModalShell>

  <!-- Delete Confirm Modal -->
  <ModalShell
    :model-value="showDeleteModal"
    :title="deleteTargets.length > 1 ? t({ 'zh-CN': '批量删除项目', en: 'Delete selected items', ja: '選択項目を一括削除' }) : (deleteTargets[0]?.kind === 'note' ? t({ 'zh-CN': '删除笔记', en: 'Delete note', ja: 'ノートを削除' }) : t({ 'zh-CN': '删除文件', en: 'Delete file', ja: 'ファイルを削除' }))"
    size="sm"
    :prevent-close="isDeleting"
    @update:model-value="emit('update:showDeleteModal', $event)"
  >
    <p class="delete-confirm-copy">
      <template v-if="deleteTargets.length === 1 && deleteTargets[0].kind === 'note'">
        {{ t({ 'zh-CN': '确定将笔记「{name}」移出资料库吗？删除后工作区与云端同步记录将一并移除。', en: 'Remove note "{name}" from your library? It will also be removed from the workspace and synced across devices.', ja: 'ノート「{name}」をライブラリから削除しますか？ワークスペースと同期済みデータからも削除されます。' }, { name: deleteTargets[0].title }) }}
      </template>
      <template v-else-if="deleteTargets.length === 1">
        {{ t({ 'zh-CN': '确定将「{name}」移出资料库吗？该文件关联的文档索引将同步清理。', en: 'Remove "{name}" from your library? Its document index will also be cleaned up.', ja: '「{name}」をライブラリから削除しますか？関連するドキュメント索引も削除されます。' }, { name: deleteTargets[0].title }) }}
      </template>
      <template v-else>
        {{ t({ 'zh-CN': '确定删除选中的 {count} 个项目吗？关联的文档索引或笔记记录将一并移除。', en: 'Delete {count} selected items? Their associated document indexes and notes will also be removed.', ja: '選択した {count} 件の項目を削除しますか？関連する索引とノート記録も削除されます。' }, { count: deleteTargets.length }) }}
      </template>
    </p>
    <template #footer>
      <div class="dialog-footer">
        <button
          type="button"
          class="secondary-btn"
          :disabled="isDeleting"
          @click="emit('update:showDeleteModal', false)"
        >
          {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }) }}
        </button>
        <button
          type="button"
          class="danger-btn"
          :disabled="isDeleting"
          @click="emit('confirmDelete')"
        >
          {{ isDeleting ? t({ 'zh-CN': '删除中...', en: 'Deleting…', ja: '削除中…' }) : t({ 'zh-CN': '确认删除', en: 'Delete', ja: '削除する' }) }}
        </button>
      </div>
    </template>
  </ModalShell>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { t } from '@/i18n'
import ModalShell from '@/components/modal/ModalShell.vue'
import type { ExplorerItem, RenameTarget } from '../assetTypes'

const props = defineProps<{
  showRenameModal: boolean
  renameTarget: RenameTarget | null
  renameDraft: string
  isRenaming: boolean
  showDeleteModal: boolean
  deleteTargets: ExplorerItem[]
  isDeleting: boolean
  bindRenameInput: (el: HTMLInputElement | null) => void
}>()

const emit = defineEmits<{
  'update:showRenameModal': [value: boolean]
  'update:renameDraft': [value: string]
  submitRename: []
  'update:showDeleteModal': [value: boolean]
  confirmDelete: []
}>()

const bindRenameInputElement = (el: Element | ComponentPublicInstance | null) => {
  props.bindRenameInput(el instanceof HTMLInputElement ? el : null)
}

const handleRenameInput = (event: Event) => {
  const target = event.target
  if (target instanceof HTMLInputElement) {
    emit('update:renameDraft', target.value)
  }
}
</script>

<style scoped>
.dialog-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dialog-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-muted, #686862);
}

.dialog-input {
  height: 36px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid rgba(17, 17, 15, 0.15);
  background: #FFFFFF;
  color: #1A1A18;
  font-size: 13.5px;
  outline: none;
}

.dialog-input:focus {
  border-color: #6B7B5C;
}

html.dark .dialog-input {
  background: #2C2B28;
  border-color: rgba(255, 255, 255, 0.15);
  color: #E5E5E0;
}

html.dark .dialog-input:focus {
  border-color: #8DA17B;
}

.delete-confirm-copy {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--text-primary, #1A1A18);
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.import-btn {
  height: 32px;
  padding: 0 13px;
  border-radius: 8px;
  border: none;
  background: #6B7B5C;
  color: #FFFFFF;
  font-size: 12.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition: opacity 0.15s ease, transform 0.12s ease;
}

html.dark .import-btn {
  background: #8DA17B;
}

.import-btn:hover:not(:disabled) {
  opacity: 0.92;
}

.import-btn:active:not(:disabled) {
  transform: scale(0.98);
}

.import-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.secondary-btn {
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid rgba(17, 17, 15, 0.12);
  background: transparent;
  color: #1A1A18;
  font-size: 12.5px;
  cursor: pointer;
}

html.dark .secondary-btn {
  border-color: rgba(255, 255, 255, 0.14);
  color: #E5E5E0;
}

.secondary-btn:hover:not(:disabled) {
  background: #ECEAE4;
}

html.dark .secondary-btn:hover:not(:disabled) {
  background: #2C2B28;
}

.danger-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  border: none;
  background: #B91C1C;
  color: #FFFFFF;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.danger-btn:hover:not(:disabled) {
  opacity: 0.92;
}

.danger-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
