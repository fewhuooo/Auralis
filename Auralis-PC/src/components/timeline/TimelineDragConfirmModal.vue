<script setup lang="ts">
import { computed } from 'vue'
import { IconArrowRight, IconInfoCircle } from '@tabler/icons-vue'
import ModalShell from '@/components/modal/ModalShell.vue'
import { locale, t } from '@/i18n'

const props = withDefaults(defineProps<{
  modelValue: boolean
  taskTitle: string
  actionLabel?: string
  beforeSummary: string
  afterSummary: string
  overlappingTitles?: string[]
  saving?: boolean
  errorMessage?: string
}>(), {
  actionLabel: undefined,
  overlappingTitles: () => [],
  saving: false,
  errorMessage: '',
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  confirm: []
  cancel: []
}>()

const modalTitle = computed(
  () => props.actionLabel || t({ 'zh-CN': '确认调整日程', en: 'Confirm schedule change', ja: '予定の変更を確認' }),
)

const overlapNotice = computed(() => {
  const titles = props.overlappingTitles
  if (!titles || titles.length === 0) return ''
  const head = titles.slice(0, 2)
  if (locale.value === 'en') {
    const preview = head.map((name) => `"${name}"`).join(', ')
    const suffix = titles.length > 2 ? ` and ${titles.length - 2} more` : ''
    return `Overlaps with ${preview}${suffix}; blocks will appear side by side.`
  }
  const preview = head.map((name) => `「${name}」`).join('、')
  if (locale.value === 'ja') {
    const suffix = titles.length > 2 ? ` など計 ${titles.length} 件` : ''
    return `${preview}${suffix} と時間帯が重複しますが、並べて表示されます`
  }
  const suffix = titles.length > 2 ? ` 等 ${titles.length} 项` : ''
  return `该时段与 ${preview}${suffix} 重叠，确认后将并排显示`
})

function handleCancel(): void {
  if (props.saving) return
  emit('update:modelValue', false)
  emit('cancel')
}

function handleConfirm(): void {
  if (props.saving) return
  emit('confirm')
}
</script>

<template>
  <ModalShell
    :model-value="modelValue"
    :title="modalTitle"
    size="sm"
    :prevent-close="saving"
    @update:model-value="$emit('update:modelValue', $event)"
    @close="handleCancel"
  >
    <div class="drag-confirm-body">
      <div class="drag-confirm-task-title">{{ taskTitle }}</div>

      <div class="drag-confirm-compare">
        <div class="compare-slot">
          <span class="compare-label">{{ t({ 'zh-CN': '原时间', en: 'Before', ja: '変更前' }) }}</span>
          <span class="compare-value">{{ beforeSummary }}</span>
        </div>
        <IconArrowRight :size="16" class="compare-arrow" />
        <div class="compare-slot is-target">
          <span class="compare-label">{{ t({ 'zh-CN': '现时间', en: 'After', ja: '変更後' }) }}</span>
          <span class="compare-value">{{ afterSummary }}</span>
        </div>
      </div>

      <div v-if="overlapNotice" class="drag-confirm-overlap">
        <IconInfoCircle :size="16" class="overlap-icon" />
        <span>{{ overlapNotice }}</span>
      </div>

      <div v-if="errorMessage" class="drag-confirm-error">{{ errorMessage }}</div>
    </div>

    <template #footer>
      <div class="drag-confirm-footer">
        <button type="button" class="btn-secondary" :disabled="saving" @click="handleCancel">
          {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }) }}
        </button>
        <button type="button" class="btn-primary" :disabled="saving" @click="handleConfirm">
          {{ saving ? t({ 'zh-CN': '保存中…', en: 'Saving…', ja: '保存中…' }) : t({ 'zh-CN': '确认调整', en: 'Confirm', ja: '確定する' }) }}
        </button>
      </div>
    </template>
  </ModalShell>
</template>

<style scoped>
.drag-confirm-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.drag-confirm-task-title {
  font-size: var(--font-size-body);
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.4;
  word-break: break-word;
}

.drag-confirm-compare {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--modal-inset-bg);
  border: 1px solid var(--modal-inset-border);
}

.compare-slot {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.compare-label {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-muted);
}

.compare-value {
  font-size: var(--font-size-body-sm);
  font-weight: 500;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.compare-slot.is-target .compare-value {
  color: var(--text-primary);
  font-weight: 600;
}

.compare-arrow {
  color: var(--color-zen-sage);
  flex-shrink: 0;
}

.drag-confirm-overlap {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: rgba(139, 154, 110, 0.12);
  border: 1px solid rgba(139, 154, 110, 0.26);
  color: var(--text-secondary);
  font-size: var(--font-size-body-sm);
  line-height: 1.45;
}

.overlap-icon {
  color: var(--color-zen-sage);
  flex-shrink: 0;
  margin-top: 2px;
}

.drag-confirm-error {
  padding: 9px 12px;
  border-radius: var(--radius-md);
  background: rgba(212, 83, 83, 0.1);
  border: 1px solid rgba(212, 83, 83, 0.28);
  color: #b84242;
  font-size: var(--font-size-body-sm);
}

html.dark .drag-confirm-error {
  color: #f08a8a;
}

.drag-confirm-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  width: 100%;
}

.btn-secondary,
.btn-primary {
  height: 36px;
  padding: 0 16px;
  border-radius: var(--radius-md);
  font-size: var(--font-size-body-sm);
  font-weight: 600;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.btn-secondary {
  border: 1px solid var(--border-default);
  background: transparent;
  color: var(--text-secondary);
}

.btn-secondary:hover:not(:disabled) {
  background: var(--border-subtle);
  color: var(--text-primary);
}

.btn-primary {
  border: none;
  background: var(--color-zen-sage);
  color: var(--text-inverse);
}

.btn-primary:hover:not(:disabled) {
  background: var(--color-sage-dark);
}

.btn-secondary:disabled,
.btn-primary:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
