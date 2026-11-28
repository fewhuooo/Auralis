<template>
  <Teleport to="body">
    <Transition name="subject-popover-fade">
      <div
        v-if="modelValue"
        ref="popoverRef"
        class="subject-popover"
        :style="popoverStyle"
        role="dialog"
        aria-modal="false"
        :aria-label="popoverTitle"
      >
        <div class="popover-header">
          <div class="popover-title-wrap">
            <span class="popover-header-badge">
              <ElIcon :size="15">
                <component :is="getSubjectIconComponent(form.icon)" />
              </ElIcon>
            </span>
            <h3 class="popover-title">{{ popoverTitle }}</h3>
          </div>
          <button
            type="button"
            class="popover-close-btn"
            :disabled="saving"
            :aria-label="t({ 'zh-CN': '关闭', en: 'Close', ja: '閉じる' })"
            @click="handleClose"
          >
            <IconX :size="15" :stroke-width="2" />
          </button>
        </div>

        <form class="subject-form" novalidate @submit.prevent="handleSave">
          <div class="popover-field">
            <label for="subj-name" class="popover-field-label">
              {{ t({ 'zh-CN': '学科名称', en: 'Subject name', ja: '科目名' }) }}
              <span class="required">*</span>
            </label>
            <input
              id="subj-name"
              ref="nameInputRef"
              v-model="form.name"
              type="text"
              :disabled="saving"
              :placeholder="t({ 'zh-CN': '例如: 算法与数据结构、应用物理学', en: 'For example: Algorithms, Applied Physics', ja: '例：アルゴリズム、応用物理学' })"
              maxlength="20"
              required
              class="popover-title-input"
            />
          </div>

          <div class="popover-field">
            <span class="popover-field-label">{{ t({ 'zh-CN': '选择空间图标', en: 'Subject icon', ja: '科目のアイコン' }) }}</span>
            <div class="icon-grid">
              <button
                v-for="option in subjectIconOptions"
                :key="option.key"
                type="button"
                class="icon-btn"
                :class="{ 'is-selected': form.icon === option.key }"
                :disabled="saving"
                :title="t(iconLabels[option.key])"
                :aria-label="t({ 'zh-CN': '选择{name}图标', en: 'Select {name} icon', ja: '{name}のアイコンを選択' }, { name: t(iconLabels[option.key]) })"
                @click="form.icon = option.key"
              >
                <ElIcon :size="17"><component :is="option.component" /></ElIcon>
              </button>
            </div>
          </div>

          <div class="popover-field">
            <label for="subj-desc" class="popover-field-label">{{ t({ 'zh-CN': '学科简述', en: 'Description', ja: '説明' }) }}</label>
            <textarea
              id="subj-desc"
              v-model="form.description"
              :disabled="saving"
              :placeholder="t({ 'zh-CN': '简短描述这个学科的研究方向或课程定位...', en: 'Briefly describe the subject or course…', ja: '科目や授業の概要を入力…' })"
              maxlength="100"
              rows="2"
              class="popover-textarea"
            ></textarea>
          </div>

          <div class="popover-footer">
            <button
              type="button"
              class="popover-btn is-secondary"
              :disabled="saving"
              @click="handleClose"
            >
              {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }) }}
            </button>
            <button
              type="submit"
              class="popover-btn is-primary"
              :disabled="saving || !form.name.trim()"
            >
              {{ isEdit ? t({ 'zh-CN': '保存修改', en: 'Save changes', ja: '変更を保存' }) : t({ 'zh-CN': '确认创建', en: 'Create subject', ja: '科目を作成' }) }}
            </button>
          </div>
        </form>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElIcon } from 'element-plus'
import { IconX } from '@tabler/icons-vue'
import {
  getSubjectIconComponent,
  subjectIconOptions
} from '@/utils/subjectIcon'

export interface SubjectPopoverAnchor {
  top: number
  left: number
  right: number
  bottom: number
  placement?: 'left' | 'right' | 'below-end' | 'below-start'
}

export interface SubjectFormInput {
  id?: string
  name?: string
  description?: string
  icon?: string
  iconKey?: string
  version?: number
}

export interface SubjectFormPayload {
  id: string
  name: string
  description: string
  icon: string
  version: number
}

interface SubjectProps {
  modelValue?: boolean
  saving?: boolean
  subjectData?: SubjectFormInput | null
  anchor?: SubjectPopoverAnchor | null
}

const POPOVER_WIDTH = 380
const ESTIMATED_POPOVER_HEIGHT = 384
const VIEWPORT_PADDING = 16
const ANCHOR_GAP = 10

const props = withDefaults(defineProps<SubjectProps>(), {
  modelValue: true,
  saving: false,
  subjectData: null,
  anchor: null
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'close'): void
  (e: 'save', data: SubjectFormPayload): void
}>()

const iconLabels = {
  math: { 'zh-CN': '高等数学', en: 'Mathematics', ja: '数学' },
  code: { 'zh-CN': '程序设计', en: 'Programming', ja: 'プログラミング' },
  physics: { 'zh-CN': '大学物理', en: 'Physics', ja: '物理学' },
  chemistry: { 'zh-CN': '基础化学', en: 'Chemistry', ja: '化学' },
  biology: { 'zh-CN': '生命科学', en: 'Life sciences', ja: '生命科学' },
  computer: { 'zh-CN': '电子信息', en: 'Electronics and information technology', ja: '電子情報' },
  analysis: { 'zh-CN': '数据与AI', en: 'Data and AI', ja: 'データと AI' },
  language: { 'zh-CN': '学术外语', en: 'Academic languages', ja: '学術外国語' },
  book: { 'zh-CN': '文学传播', en: 'Literature and communication', ja: '文学・コミュニケーション' },
  economics: { 'zh-CN': '经济金融', en: 'Economics and finance', ja: '経済・金融' },
  business: { 'zh-CN': '工商管理', en: 'Business administration', ja: '経営学' },
  law: { 'zh-CN': '法律法学', en: 'Law', ja: '法学' },
  medicine: { 'zh-CN': '临床医学', en: 'Clinical medicine', ja: '臨床医学' },
  engineering: { 'zh-CN': '建筑土木', en: 'Architecture and civil engineering', ja: '建築・土木工学' },
  art: { 'zh-CN': '艺术设计', en: 'Art and design', ja: '芸術・デザイン' },
  school: { 'zh-CN': '通识思政', en: 'General and civic education', ja: '教養・市民教育' },
}

const popoverRef = ref<HTMLElement | null>(null)
const nameInputRef = ref<HTMLInputElement | null>(null)
const viewport = ref({
  width: typeof window !== 'undefined' ? window.innerWidth : 1280,
  height: typeof window !== 'undefined' ? window.innerHeight : 800,
})

const isEdit = ref(false)
const form = ref<SubjectFormPayload>({
  id: '',
  name: '',
  description: '',
  icon: 'book',
  version: 0
})

const popoverTitle = computed(() => (
  isEdit.value
    ? t({ 'zh-CN': '编辑学科空间', en: 'Edit subject', ja: '科目を編集' })
    : t({ 'zh-CN': '创建学科空间', en: 'Create subject', ja: '科目を作成' })
))

const clampCoord = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const resolveBelowPosition = (
  anchor: SubjectPopoverAnchor,
  preferredLeft: number,
  viewportWidth: number,
  viewportHeight: number,
  popoverWidth: number,
  popoverHeight: number,
) => {
  const maxLeft = Math.max(VIEWPORT_PADDING, viewportWidth - popoverWidth - VIEWPORT_PADDING)
  const maxTop = Math.max(VIEWPORT_PADDING, viewportHeight - popoverHeight - VIEWPORT_PADDING)
  const preferredTop = anchor.bottom + 8
  const rawTop = preferredTop + popoverHeight <= viewportHeight - VIEWPORT_PADDING
    ? preferredTop
    : anchor.top - popoverHeight - 8
  return {
    left: clampCoord(preferredLeft, VIEWPORT_PADDING, maxLeft),
    top: clampCoord(rawTop, VIEWPORT_PADDING, maxTop),
  }
}

const popoverStyle = computed(() => {
  const { width: viewportWidth, height: viewportHeight } = viewport.value
  const width = Math.min(POPOVER_WIDTH, Math.max(260, viewportWidth - VIEWPORT_PADDING * 2))
  const height = Math.min(ESTIMATED_POPOVER_HEIGHT, Math.max(240, viewportHeight - VIEWPORT_PADDING * 2))

  if (!props.anchor) {
    const left = Math.max(VIEWPORT_PADDING, Math.round((viewportWidth - width) / 2))
    const top = Math.max(VIEWPORT_PADDING, Math.round((viewportHeight - height) / 2))
    return {
      left: `${left}px`,
      top: `${top}px`,
    }
  }

  const anchor = props.anchor
  const placement = anchor.placement ?? 'right'

  if (placement === 'below-end') {
    const pos = resolveBelowPosition(anchor, anchor.right - width, viewportWidth, viewportHeight, width, height)
    return { left: `${Math.round(pos.left)}px`, top: `${Math.round(pos.top)}px` }
  }

  if (placement === 'below-start') {
    const pos = resolveBelowPosition(anchor, anchor.left, viewportWidth, viewportHeight, width, height)
    return { left: `${Math.round(pos.left)}px`, top: `${Math.round(pos.top)}px` }
  }

  const maxLeft = Math.max(VIEWPORT_PADDING, viewportWidth - width - VIEWPORT_PADDING)
  const maxTop = Math.max(VIEWPORT_PADDING, viewportHeight - height - VIEWPORT_PADDING)
  const leftCandidate = anchor.left - width - ANCHOR_GAP
  const rightCandidate = anchor.right + ANCHOR_GAP
  const rawLeft = placement === 'left'
    ? (leftCandidate >= VIEWPORT_PADDING ? leftCandidate : rightCandidate)
    : (rightCandidate + width <= viewportWidth - VIEWPORT_PADDING ? rightCandidate : leftCandidate)

  return {
    left: `${Math.round(clampCoord(rawLeft, VIEWPORT_PADDING, maxLeft))}px`,
    top: `${Math.round(clampCoord(anchor.top - 8, VIEWPORT_PADDING, maxTop))}px`,
  }
})

const updateViewport = () => {
  if (typeof window === 'undefined') return
  viewport.value = {
    width: window.innerWidth,
    height: window.innerHeight,
  }
}

const initForm = () => {
  if (props.subjectData) {
    isEdit.value = true
    form.value = {
      id: props.subjectData.id || '',
      name: props.subjectData.name || '',
      description: props.subjectData.description || '',
      icon: props.subjectData.iconKey || props.subjectData.icon || 'book',
      version: props.subjectData.version || 0
    }
    return
  }
  isEdit.value = false
  form.value = {
    id: '',
    name: '',
    description: '',
    icon: 'book',
    version: 0
  }
}

watch(
  () => props.subjectData,
  () => {
    initForm()
  },
  { immediate: true }
)

watch(
  () => props.modelValue,
  (val) => {
    if (!val) return
    initForm()
    void nextTick(() => {
      updateViewport()
      nameInputRef.value?.focus()
    })
  }
)

const handleClose = () => {
  if (props.saving) return
  emit('update:modelValue', false)
  emit('close')
}

const handleSave = () => {
  if (props.saving || !form.value.name.trim()) return
  emit('save', { ...form.value })
}

const handleKeyDown = (event: KeyboardEvent) => {
  if (!props.modelValue || event.key !== 'Escape') return
  handleClose()
}

const handleDocumentMouseDown = (event: MouseEvent) => {
  if (!props.modelValue || props.saving) return
  const target = event.target
  if (popoverRef.value && typeof Node !== 'undefined' && target instanceof Node && popoverRef.value.contains(target)) {
    return
  }
  // 触发按钮自身的点击会负责同目标切换关闭，避免 mousedown 先关后 click 又重开
  if (typeof Element !== 'undefined' && target instanceof Element && target.closest('[data-subject-popover-trigger]')) {
    return
  }
  handleClose()
}

onMounted(() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  updateViewport()
  window.addEventListener('resize', updateViewport)
  window.addEventListener('keydown', handleKeyDown)
  document.addEventListener('mousedown', handleDocumentMouseDown)
})

onBeforeUnmount(() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  window.removeEventListener('resize', updateViewport)
  window.removeEventListener('keydown', handleKeyDown)
  document.removeEventListener('mousedown', handleDocumentMouseDown)
})
</script>

<style scoped>
.subject-popover {
  position: fixed;
  z-index: 2600;
  width: min(380px, calc(100vw - 32px));
  background: var(--modal-bg, #FFFFFF);
  border: 1px solid var(--modal-border, #ECE4D7);
  border-radius: 12px;
  box-shadow: var(--modal-shadow, 0 14px 36px rgba(34, 30, 24, 0.14), 0 3px 10px rgba(34, 30, 24, 0.06));
  color: var(--ink-primary, #2C2E2B);
  overflow: hidden;
}

html.dark .subject-popover {
  background: var(--modal-bg, #22211E);
  border-color: var(--modal-border, rgba(255, 255, 255, 0.1));
  color: var(--text-primary, #E6DFD8);
}

.popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px 10px;
  border-bottom: 1px solid var(--hairline-divider, #F2EFE9);
}

html.dark .popover-header {
  border-bottom-color: rgba(255, 255, 255, 0.08);
}

.popover-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.popover-header-badge {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: var(--modal-accent, #6B7B5C);
  color: #FFFFFF;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.popover-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--text-primary, #2C2E2B);
  line-height: 1.3;
}

html.dark .popover-title {
  color: var(--text-primary, #E6DFD8);
}

.popover-close-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-muted, #8A8882);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.popover-close-btn:hover:not(:disabled) {
  background: var(--modal-inset-bg, #F5F2EB);
  color: var(--text-primary, #2C2E2B);
}

.popover-close-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.subject-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
}

.popover-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.popover-field-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary, #5C5B56);
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

html.dark .popover-field-label {
  color: var(--text-secondary, #B5AEA4);
}

.required {
  color: #C25E53;
}

.popover-title-input {
  width: 100%;
  box-sizing: border-box;
  border: none;
  border-bottom: 1.5px solid var(--modal-border, #E5DDD0);
  border-radius: 0;
  padding: 6px 2px 7px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary, #1C1C1A);
  background: transparent;
  outline: none;
  transition: border-color 0.16s ease;
}

.popover-title-input:focus {
  border-bottom-color: var(--modal-accent, #6B7B5C);
}

.popover-title-input::placeholder {
  font-weight: 400;
  color: var(--text-muted, #9A968E);
}

.popover-title-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

html.dark .popover-title-input {
  color: var(--text-primary, #E6DFD8);
  border-bottom-color: rgba(255, 255, 255, 0.14);
}

.icon-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 6px;
}

.icon-btn {
  background: var(--modal-inset-bg, #FAF7F2);
  border: 1px solid var(--modal-inset-border, rgba(0, 0, 0, 0.08));
  border-radius: 8px;
  height: 34px;
  color: var(--text-secondary, #2C2C28);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease, color 0.16s ease, transform 0.16s ease;
}

.icon-btn:hover:not(:disabled) {
  background: #FFFFFF;
  border-color: var(--modal-accent, #6B7B5C);
  color: var(--text-primary, #1C1C1A);
  transform: translateY(-1px);
}

.icon-btn.is-selected {
  background: var(--modal-accent-subtle, rgba(107, 123, 92, 0.14));
  border-color: var(--modal-accent, #6B7B5C);
  color: var(--modal-accent, #5B6B4D);
  box-shadow: 0 0 0 1.5px rgba(107, 123, 92, 0.28);
}

.icon-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

html.dark .icon-btn {
  background: var(--modal-inset-bg, #2E2C29);
  border-color: var(--modal-inset-border, rgba(255, 255, 255, 0.08));
  color: var(--text-primary, #E6DFD8);
}

html.dark .icon-btn:hover:not(:disabled) {
  background: var(--color-bg-secondary, #292825);
  border-color: var(--modal-accent, #A3B19B);
  color: #FFFFFF;
}

html.dark .icon-btn.is-selected {
  background: rgba(163, 177, 155, 0.2);
  border-color: var(--modal-accent, #A3B19B);
  color: #B4C4AA;
  box-shadow: 0 0 0 1.5px rgba(163, 177, 155, 0.35);
}

.popover-textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--modal-inset-border, rgba(0, 0, 0, 0.09));
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--text-primary, #1C1C1A);
  background: var(--modal-inset-bg, #FAF7F2);
  resize: none;
  outline: none;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.popover-textarea:focus {
  border-color: var(--modal-accent, #6B7B5C);
  background: #FFFFFF;
}

.popover-textarea::placeholder {
  color: var(--text-muted, #9A968E);
}

.popover-textarea:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

html.dark .popover-textarea {
  background: var(--modal-inset-bg, #2E2C29);
  border-color: rgba(255, 255, 255, 0.1);
  color: var(--text-primary, #E6DFD8);
}

html.dark .popover-textarea:focus {
  background: rgba(255, 255, 255, 0.04);
  border-color: var(--modal-accent, #A3B19B);
}

.popover-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--hairline-divider, #F2EFE9);
}

html.dark .popover-footer {
  border-top-color: rgba(255, 255, 255, 0.08);
}

.popover-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 600;
  border: 1px solid transparent;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.popover-btn.is-secondary {
  background: transparent;
  border-color: var(--modal-border, #E5DDD0);
  color: var(--text-secondary, #5C5B56);
}

.popover-btn.is-secondary:hover:not(:disabled) {
  background: var(--modal-inset-bg, #F5F2EB);
  color: var(--text-primary, #2C2E2B);
}

html.dark .popover-btn.is-secondary {
  border-color: rgba(255, 255, 255, 0.14);
  color: var(--text-secondary, #C6BFB5);
}

.popover-btn.is-primary {
  background: var(--modal-accent, #6B7B5C);
  color: #FFFFFF;
}

.popover-btn.is-primary:hover:not(:disabled) {
  background: var(--color-primary-accent-hover, #5B6B4D);
}

.popover-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.subject-popover-fade-enter-active,
.subject-popover-fade-leave-active {
  transition: opacity 0.16s cubic-bezier(0.16, 1, 0.3, 1), transform 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}

.subject-popover-fade-enter-from,
.subject-popover-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.985);
}
</style>
