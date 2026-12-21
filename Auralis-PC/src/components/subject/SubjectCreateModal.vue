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
          <h3 class="popover-title">{{ popoverTitle }}</h3>
          <button
            type="button"
            class="popover-close-btn"
            :disabled="saving"
            :aria-label="t({ 'zh-CN': '关闭', en: 'Close', ja: '閉じる' })"
            @click="handleClose"
          >
            <IconX :size="14" :stroke-width="2" />
          </button>
        </div>

        <form class="subject-form" novalidate @submit.prevent="handleSave">
          <div class="popover-hero-row">
            <span class="popover-icon-preview" aria-hidden="true">
              <ElIcon :size="20">
                <component :is="getSubjectIconComponent(form.icon)" />
              </ElIcon>
            </span>
            <label for="subj-name" class="sr-only">
              {{ t({ 'zh-CN': '学科名称', en: 'Subject name', ja: '科目名' }) }}
            </label>
            <input
              id="subj-name"
              ref="nameInputRef"
              v-model="form.name"
              type="text"
              :disabled="saving"
              :placeholder="t({ 'zh-CN': '输入学科名称（必填）', en: 'Subject name (required)', ja: '科目名を入力（必須）' })"
              maxlength="120"
              required
              class="popover-name-input"
            />
          </div>

          <div class="popover-field">
            <label for="subj-desc" class="sr-only">
              {{ t({ 'zh-CN': '学科简述', en: 'Description', ja: '説明' }) }}
            </label>
            <textarea
              id="subj-desc"
              v-model="form.description"
              :disabled="saving"
              :placeholder="t({ 'zh-CN': '补充研究方向或课程简述（可选）', en: 'Optional brief description…', ja: '科目の概要を入力（任意）…' })"
              maxlength="2000"
              rows="2"
              class="popover-textarea"
            ></textarea>
          </div>

          <div class="popover-field">
            <div class="course-end-head">
              <label for="subj-course-end" class="icon-tray-label">
                {{ t({ 'zh-CN': '结课时间（可选）', en: 'Course end date (optional)', ja: '終了日（任意）' }) }}
              </label>
              <button
                v-if="form.courseEndDate"
                type="button"
                class="course-end-clear"
                :disabled="saving"
                @click="form.courseEndDate = null"
              >
                {{ t({ 'zh-CN': '清空', en: 'Clear', ja: 'クリア' }) }}
              </button>
            </div>
            <input
              id="subj-course-end"
              :value="form.courseEndDate ?? ''"
              type="date"
              :disabled="saving"
              class="popover-date-input"
              @input="handleCourseEndInput"
            />
            <span class="course-end-hint">
              {{ t({ 'zh-CN': '设置后考前自动收紧间隔，到期后自动暂停提醒；留空则长期复习。', en: 'Compresses intervals before the date and pauses reminders afterward; leave blank for long-term review.', ja: '期日前に間隔を調整し、終了後は通知を停止します。空欄なら長期復習。' }) }}
            </span>
          </div>

          <div class="popover-field">
            <div class="icon-tray-head">
              <span class="icon-tray-label">{{ t({ 'zh-CN': '图标', en: 'Icon', ja: 'アイコン' }) }}</span>
              <span class="icon-tray-selected">{{ t(selectedIconLabel) }}</span>
            </div>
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
import { isTopModal, registerModal, unregisterModal, updateModalContainer } from '@/components/modal/modalManager'
import {
  getSubjectIconComponent,
  subjectIconOptions
} from '@/utils/subjectIcon'

export interface SubjectPopoverAnchor {
  top: number
  left: number
  right: number
  bottom: number
  placement?: 'left' | 'right' | 'below-end' | 'below-start' | 'center'
}

export interface SubjectFormInput {
  id?: string
  name?: string
  description?: string
  icon?: string
  iconKey?: string
  version?: number
  courseEndDate?: string | null
}

export interface SubjectFormPayload {
  id: string
  name: string
  description: string
  icon: string
  version: number
  courseEndDate: string | null
}

interface SubjectProps {
  modelValue?: boolean
  saving?: boolean
  subjectData?: SubjectFormInput | null
  anchor?: SubjectPopoverAnchor | null
}

const POPOVER_WIDTH = 356
const ESTIMATED_POPOVER_HEIGHT = 396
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
const SUBJECT_MODAL_ID = 'subject-create-modal'
const allocatedZIndex = ref(1100)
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
  version: 0,
  courseEndDate: null,
})

const popoverTitle = computed(() => (
  isEdit.value
    ? t({ 'zh-CN': '编辑学科', en: 'Edit subject', ja: '科目を編集' })
    : t({ 'zh-CN': '新建学科', en: 'New subject', ja: '科目を作成' })
))

const selectedIconLabel = computed(() => (
  iconLabels[form.value.icon as keyof typeof iconLabels] ?? iconLabels.book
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
  const zIndex = String(allocatedZIndex.value)

  if (!props.anchor) {
    const left = Math.max(VIEWPORT_PADDING, Math.round((viewportWidth - width) / 2))
    const top = Math.max(VIEWPORT_PADDING, Math.round((viewportHeight - height) / 2))
    return {
      left: `${left}px`,
      top: `${top}px`,
      zIndex,
    }
  }

  const anchor = props.anchor
  const placement = anchor.placement ?? 'right'

  if (placement === 'center') {
    const maxLeft = Math.max(VIEWPORT_PADDING, viewportWidth - width - VIEWPORT_PADDING)
    const maxTop = Math.max(VIEWPORT_PADDING, viewportHeight - height - VIEWPORT_PADDING)
    const centeredLeft = (anchor.left + anchor.right - width) / 2
    const centeredTop = (viewportHeight - height) / 2
    return {
      left: `${Math.round(clampCoord(centeredLeft, VIEWPORT_PADDING, maxLeft))}px`,
      top: `${Math.round(clampCoord(centeredTop, VIEWPORT_PADDING, maxTop))}px`,
      zIndex,
    }
  }

  if (placement === 'below-end') {
    const pos = resolveBelowPosition(anchor, anchor.right - width, viewportWidth, viewportHeight, width, height)
    return { left: `${Math.round(pos.left)}px`, top: `${Math.round(pos.top)}px`, zIndex }
  }

  if (placement === 'below-start') {
    const pos = resolveBelowPosition(anchor, anchor.left, viewportWidth, viewportHeight, width, height)
    return { left: `${Math.round(pos.left)}px`, top: `${Math.round(pos.top)}px`, zIndex }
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
    zIndex,
  }
})

const updateViewport = () => {
  if (typeof window === 'undefined') return
  viewport.value = {
    width: window.innerWidth,
    height: window.innerHeight,
  }
}

const focusNameInput = () => {
  void nextTick(() => {
    updateViewport()
    nameInputRef.value?.focus()
  })
}

const initForm = () => {
  if (props.subjectData) {
    isEdit.value = true
    form.value = {
      id: props.subjectData.id || '',
      name: props.subjectData.name || '',
      description: props.subjectData.description || '',
      icon: props.subjectData.iconKey || props.subjectData.icon || 'book',
      version: props.subjectData.version || 0,
      courseEndDate: props.subjectData.courseEndDate ?? null,
    }
    return
  }
  isEdit.value = false
  form.value = {
    id: '',
    name: '',
    description: '',
    icon: 'book',
    version: 0,
    courseEndDate: null,
  }
}

const handleCourseEndInput = (event: Event) => {
  const target = event.target
  if (target instanceof HTMLInputElement) {
    form.value.courseEndDate = target.value.trim() ? target.value.trim() : null
  }
}

watch(
  () => [props.subjectData, props.anchor],
  (_next, prev) => {
    if (prev && props.modelValue && isEdit.value && props.subjectData?.id && form.value.id === props.subjectData.id) {
      form.value.version = props.subjectData.version ?? 0
      return
    }
    initForm()
    if (prev && props.modelValue) {
      focusNameInput()
    }
  },
  { immediate: true }
)

const handleClose = () => {
  if (props.saving) return
  emit('update:modelValue', false)
  emit('close')
}

watch(
  () => props.modelValue,
  (val) => {
    if (!val) {
      unregisterModal(SUBJECT_MODAL_ID)
      return
    }
    allocatedZIndex.value = registerModal(SUBJECT_MODAL_ID, handleClose, popoverRef.value, {
      preventClose: () => props.saving,
    }) ?? 1100
    void nextTick(() => {
      updateModalContainer(SUBJECT_MODAL_ID, popoverRef.value)
    })
    initForm()
    focusNameInput()
  },
  { immediate: true }
)

const handleSave = () => {
  if (props.saving || !form.value.name.trim()) return
  emit('save', { ...form.value })
}

const handleDocumentMouseDown = (event: MouseEvent) => {
  if (!props.modelValue || props.saving || !isTopModal(SUBJECT_MODAL_ID)) return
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
  document.addEventListener('mousedown', handleDocumentMouseDown)
})

onBeforeUnmount(() => {
  unregisterModal(SUBJECT_MODAL_ID)
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  window.removeEventListener('resize', updateViewport)
  document.removeEventListener('mousedown', handleDocumentMouseDown)
})
</script>

<style scoped>
.subject-popover {
  --sp-surface: #FFFFFF;
  --sp-border: rgba(34, 30, 24, 0.09);
  --sp-shadow: 0 18px 42px -10px rgba(34, 30, 24, 0.16), 0 4px 14px -2px rgba(34, 30, 24, 0.06);
  --sp-field-bg: #F6F5F1;
  --sp-field-focus-bg: #FFFFFF;
  --sp-field-hover-bg: rgba(107, 123, 92, 0.08);
  --sp-ink: #2C2E2B;
  --sp-ink-secondary: #5C5B56;
  --sp-ink-muted: #8E8B84;
  --sp-accent: #6B7B5C;
  --sp-accent-hover: #5B6B4D;
  --sp-accent-ink: #4F6338;
  --sp-accent-tint: rgba(107, 123, 92, 0.11);
  --sp-focus-ring: rgba(107, 123, 92, 0.24);
  --sp-pill-shadow: 0 1px 3px rgba(28, 30, 26, 0.1), 0 0 0 1px rgba(107, 123, 92, 0.22);
  --sp-disabled-bg: #EAE8E1;
  --sp-disabled-ink: #9E9C94;

  position: fixed;
  z-index: 1100;
  width: min(356px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  background: var(--sp-surface);
  border: 1px solid var(--sp-border);
  border-radius: 14px;
  box-shadow: var(--sp-shadow);
  color: var(--sp-ink);
  font-family: inherit;
  scrollbar-width: thin;
}

html.dark .subject-popover {
  --sp-surface: #242320;
  --sp-border: rgba(255, 255, 255, 0.1);
  --sp-shadow: 0 20px 48px rgba(0, 0, 0, 0.48), 0 4px 16px rgba(0, 0, 0, 0.28);
  --sp-field-bg: #2E2D29;
  --sp-field-focus-bg: #34322E;
  --sp-field-hover-bg: rgba(255, 255, 255, 0.06);
  --sp-ink: #E8E4DC;
  --sp-ink-secondary: #B9B3A9;
  --sp-ink-muted: #8F8A80;
  --sp-accent: #6A7C5B;
  --sp-accent-hover: #788B68;
  --sp-accent-ink: #B9C9AB;
  --sp-accent-tint: rgba(139, 154, 110, 0.18);
  --sp-focus-ring: rgba(154, 173, 134, 0.3);
  --sp-pill-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), 0 0 0 1px rgba(163, 177, 155, 0.28);
  --sp-disabled-bg: #33322E;
  --sp-disabled-ink: #78756E;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 13px 14px 4px 16px;
}

.popover-title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--sp-ink-muted);
  line-height: 1.3;
}

.popover-close-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--sp-ink-muted);
  font-family: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.popover-close-btn:hover:not(:disabled) {
  background: var(--sp-field-bg);
  color: var(--sp-ink);
}

.popover-close-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.subject-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 6px 16px 15px;
}

.popover-hero-row {
  display: flex;
  align-items: center;
  gap: 9px;
}

.popover-icon-preview {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: var(--sp-accent-tint);
  color: var(--sp-accent-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background-color 0.16s ease, color 0.16s ease;
}

.popover-name-input {
  flex: 1;
  min-width: 0;
  height: 38px;
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: 10px;
  padding: 0 12px;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  color: var(--sp-ink);
  background: var(--sp-field-bg);
  outline: none;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.popover-name-input:focus {
  background: var(--sp-field-focus-bg);
  border-color: var(--sp-accent);
  box-shadow: 0 0 0 3px var(--sp-focus-ring);
}

.popover-name-input::placeholder {
  font-weight: 400;
  color: var(--sp-ink-muted);
}

.popover-name-input:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.popover-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.popover-textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid transparent;
  border-radius: 10px;
  padding: 8px 12px;
  font-size: 12.5px;
  line-height: 1.45;
  font-family: inherit;
  color: var(--sp-ink);
  background: var(--sp-field-bg);
  resize: none;
  outline: none;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.popover-textarea:focus {
  background: var(--sp-field-focus-bg);
  border-color: var(--sp-accent);
  box-shadow: 0 0 0 3px var(--sp-focus-ring);
}

.popover-textarea::placeholder {
  color: var(--sp-ink-muted);
}

.popover-textarea:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.icon-tray-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 2px;
}

.icon-tray-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--sp-ink-muted);
}

.icon-tray-selected {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--sp-accent-ink);
}

.icon-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 3px;
  padding: 5px;
  border-radius: 11px;
  background: var(--sp-field-bg);
}

.icon-btn {
  height: 32px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--sp-ink-secondary);
  font-family: inherit;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.icon-btn:hover:not(:disabled) {
  background: var(--sp-field-hover-bg);
  color: var(--sp-ink);
}

.icon-btn.is-selected {
  background: var(--sp-surface);
  color: var(--sp-accent-ink);
  box-shadow: var(--sp-pill-shadow);
}

.icon-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.course-end-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.course-end-clear {
  border: none;
  background: transparent;
  padding: 0 2px;
  font-size: 11.5px;
  font-family: inherit;
  color: var(--sp-ink-muted);
  cursor: pointer;
}

.course-end-clear:hover:not(:disabled) {
  color: var(--sp-accent-ink);
}

.popover-date-input {
  height: 34px;
  border: 1px solid transparent;
  border-radius: 9px;
  padding: 0 10px;
  font-size: 12.5px;
  font-family: inherit;
  color: var(--sp-ink);
  background: var(--sp-field-bg);
  outline: none;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.popover-date-input:focus {
  background: var(--sp-field-focus-bg);
  border-color: var(--sp-accent);
  box-shadow: 0 0 0 3px var(--sp-focus-ring);
}

.course-end-hint {
  font-size: 11px;
  line-height: 1.4;
  color: var(--sp-ink-muted);
}

.popover-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 2px;
}

.popover-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 600;
  font-family: inherit;
  border: none;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.popover-btn.is-secondary {
  background: transparent;
  color: var(--sp-ink-secondary);
}

.popover-btn.is-secondary:hover:not(:disabled) {
  background: var(--sp-field-bg);
  color: var(--sp-ink);
}

.popover-btn.is-secondary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.popover-btn.is-primary {
  background: var(--sp-accent);
  color: #FFFFFF;
}

.popover-btn.is-primary:hover:not(:disabled) {
  background: var(--sp-accent-hover);
}

.popover-btn.is-primary:disabled {
  background: var(--sp-disabled-bg);
  color: var(--sp-disabled-ink);
  cursor: not-allowed;
}

.subject-popover-fade-enter-active,
.subject-popover-fade-leave-active {
  transition: opacity 0.16s ease, transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.subject-popover-fade-enter-from,
.subject-popover-fade-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.975);
}
</style>
