<template>
  <div class="timer-core">
    <div class="center-block">
      <div class="timer-wrapper">
        <PomodoroRing
          :total-seconds="totalSeconds"
          :remaining-seconds="remainingSeconds"
          :is-running="isRunning"
          :color="ringColor"
          :phase-label="phaseLabel"
          :action-hint="actionHint"
          @center-click="toggleTimer"
        />
      </div>

      <div class="controls">
        <button
          class="ctrl-btn secondary"
          type="button"
          :disabled="isIdleAtStart || isBusy"
          @click="resetTimer"
        >
          {{ t({ 'zh-CN': '重置', en: 'Reset', ja: 'リセット' }) }}
        </button>

        <button
          class="main-btn"
          type="button"
          :class="{ 'is-running': isRunning, 'is-break': isBreakPhase }"
          :disabled="isBusy"
          :title="actionHint"
          :aria-label="actionHint"
          @click="toggleTimer"
        >
          <IconPlayerPause v-if="isRunning" :size="22" :stroke-width="2" />
          <IconPlayerPlay v-else :size="22" :stroke-width="2" class="play-icon-shift" />
        </button>

        <button
          class="ctrl-btn secondary"
          type="button"
          :disabled="isBusy"
          @click="skipPhase"
        >
          {{ skipLabel }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { IconPlayerPause, IconPlayerPlay } from '@tabler/icons-vue'
import { ElMessageBox, ElNotification } from 'element-plus'
import { t } from '@/i18n'
import PomodoroRing from './PomodoroRing.vue'
import { useAuthStore } from '@/store/useAuthStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'

const props = defineProps<{
  taskId?: string | null
  targetDurationSeconds?: number
  beforeStart?: () => { taskId: string | null; focusDurationSeconds?: number } | false
}>()
const authStore = useAuthStore()
const pomodoroStore = usePomodoroStore()

const actionPending = ref(false)
const confirmingInterrupt = ref(false)
const isBusy = computed(() => actionPending.value || confirmingInterrupt.value)
let isUnmounted = false
let suppressPhaseNotifications = true
let suppressManualTransitionAlert = false
let lastObservedGeneration = authStore.loginGeneration

const isRunning = computed(() => pomodoroStore.isRunning)
const isBreakPhase = computed(() => pomodoroStore.isBreakPhase)
const currentPomodoro = computed(() => pomodoroStore.currentPomodoro)
const totalSeconds = computed(() => pomodoroStore.phaseDurationSeconds)
const remainingSeconds = computed(() => pomodoroStore.remainingSeconds)
const elapsedBeforeRunMs = computed(() => pomodoroStore.runtime.elapsedBeforeRunMs)
const hasActiveSession = computed(() => Boolean(pomodoroStore.runtime.activeSession))
const isIdleAtStart = computed(() =>
  !isRunning.value && elapsedBeforeRunMs.value === 0 && !hasActiveSession.value,
)
const shouldConfirmInterrupt = computed(() =>
  !isBreakPhase.value && hasActiveSession.value && (isRunning.value || elapsedBeforeRunMs.value > 0),
)

const ringColor = computed(() => (isBreakPhase.value ? '#C89B6D' : '#6B7B5C'))

const phaseLabel = computed(() => {
  if (isBreakPhase.value) {
    if (isRunning.value) return t({ 'zh-CN': '休息中', en: 'On break', ja: '休憩中' })
    if (elapsedBeforeRunMs.value > 0) return t({ 'zh-CN': '休息已暂停', en: 'Break paused', ja: '休憩停止中' })
    return t({ 'zh-CN': '准备休息', en: 'Ready for break', ja: '休憩準備' })
  }
  if (isRunning.value) return t({ 'zh-CN': '专注中', en: 'Focusing', ja: '集中中' })
  if (elapsedBeforeRunMs.value > 0 || hasActiveSession.value) return t({ 'zh-CN': '已暂停', en: 'Paused', ja: '一時停止' })
  return t({ 'zh-CN': '准备专注', en: 'Ready to focus', ja: '集中準備' })
})

const actionHint = computed(() => {
  if (isRunning.value) {
    return t({ 'zh-CN': '点击或按空格暂停', en: 'Click or press Space to pause', ja: 'クリックまたはスペースで一時停止' })
  }
  if (isBreakPhase.value) {
    return elapsedBeforeRunMs.value > 0
      ? t({ 'zh-CN': '点击继续休息', en: 'Resume break', ja: '休憩を再開' })
      : t({ 'zh-CN': '点击开始休息', en: 'Start break', ja: '休憩を開始' })
  }
  return (elapsedBeforeRunMs.value > 0 || hasActiveSession.value)
    ? t({ 'zh-CN': '点击继续专注', en: 'Resume focus', ja: '集中を再開' })
    : t({ 'zh-CN': '点击或按空格开始专注', en: 'Click or press Space to focus', ja: 'クリックまたはスペースで開始' })
})

const skipLabel = computed(() =>
  isBreakPhase.value
    ? t({ 'zh-CN': '结束休息', en: 'End break', ja: '休憩終了' })
    : t({ 'zh-CN': '跳过', en: 'Skip', ja: 'スキップ' }),
)

async function runTimerAction(action: () => Promise<void>, suppressAlert = false): Promise<void> {
  if (isBusy.value || isUnmounted) return
  const expectedGeneration = authStore.loginGeneration
  actionPending.value = true
  if (suppressAlert) suppressManualTransitionAlert = true
  try {
    await action()
  } catch (error) {
    if (
      isUnmounted
      || authStore.loginGeneration !== expectedGeneration
      || (error instanceof Error && error.message === 'FOCUS_SESSION_SCOPE_CHANGED')
    ) {
      return
    }
    console.error('Failed to persist Pomodoro action:', error)
    ElNotification({
      title: t({ 'zh-CN': '专注状态保存失败', en: 'Could not save focus session', ja: '集中セッションを保存できませんでした' }),
      message: t({ 'zh-CN': '请稍后重试', en: 'Try again later', ja: 'しばらくしてから再試行してください' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    if (authStore.loginGeneration === expectedGeneration) {
      suppressManualTransitionAlert = false
      actionPending.value = false
    }
  }
}

async function confirmInterruptIfNeeded(actionKind: 'reset' | 'skip'): Promise<boolean> {
  if (!shouldConfirmInterrupt.value) return true
  if (isBusy.value || isUnmounted) return false
  const sessionIdBeforeConfirm = pomodoroStore.runtime.activeSession?.clientSessionId ?? null
  const phaseBeforeConfirm = pomodoroStore.runtime.phase
  const generationBeforeConfirm = authStore.loginGeneration
  const message = actionKind === 'reset'
    ? t({ 'zh-CN': '当前专注尚未完成，重置将按已专注时长记录为中断并清零计时，确定继续吗？', en: 'Resetting now will log the elapsed time as an interrupted session. Continue?', ja: '現在の集中を中断記録として保存し、タイマーをリセットしますか？' })
    : t({ 'zh-CN': '当前专注尚未完成，跳过将按已专注时长记录为中断并进入休息阶段，确定继续吗？', en: 'Skipping now will log the elapsed time as an interrupted session and move to break. Continue?', ja: '現在の集中を中断記録として保存し、休憩へ進みますか？' })
  const title = actionKind === 'reset'
    ? t({ 'zh-CN': '确认重置计时', en: 'Reset focus timer', ja: 'タイマーをリセット' })
    : t({ 'zh-CN': '确认跳过本轮专注', en: 'Skip current focus', ja: '集中をスキップ' })
  confirmingInterrupt.value = true
  try {
    await ElMessageBox.confirm(message, title, {
      confirmButtonText: t({ 'zh-CN': '继续', en: 'Continue', ja: '続行' }),
      cancelButtonText: t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }),
      type: 'warning',
    })
  } catch (error) {
    if (error === 'cancel' || error === 'close') return false
    return false
  } finally {
    confirmingInterrupt.value = false
  }
  return !isUnmounted
    && authStore.loginGeneration === generationBeforeConfirm
    && pomodoroStore.runtime.phase === phaseBeforeConfirm
    && (pomodoroStore.runtime.activeSession?.clientSessionId ?? null) === sessionIdBeforeConfirm
}

async function toggleTimer(): Promise<void> {
  if (isBusy.value) return
  if (!isRunning.value && elapsedBeforeRunMs.value === 0 && !hasActiveSession.value) {
    const resolved = props.beforeStart?.()
    if (resolved === false) return
    const nextTaskId = resolved ? resolved.taskId : (props.taskId ?? null)
    const nextDurationSeconds = resolved ? resolved.focusDurationSeconds : props.targetDurationSeconds
    const startOptions = nextDurationSeconds !== undefined
      ? { focusDurationSeconds: nextDurationSeconds }
      : undefined
    await runTimerAction(() => pomodoroStore.start(nextTaskId, startOptions))
    return
  }
  await runTimerAction(() => {
    if (isRunning.value) return pomodoroStore.pause()
    return pomodoroStore.resume()
  })
}

async function resetTimer(): Promise<void> {
  if (isIdleAtStart.value || isBusy.value) return
  if (!(await confirmInterruptIfNeeded('reset'))) return
  await runTimerAction(() => pomodoroStore.reset(), true)
}

async function skipPhase(): Promise<void> {
  if (isBusy.value) return
  if (!(await confirmInterruptIfNeeded('skip'))) return
  await runTimerAction(() => pomodoroStore.skip(), true)
}

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (event.code !== 'Space' && event.key !== ' ') return
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || isBusy.value) return
  const target = event.target as HTMLElement | null
  if (
    target
    && (target.closest('input, textarea, select, button, a, [role="button"], [contenteditable="true"]')
      || target.isContentEditable)
  ) {
    return
  }
  if (
    typeof document !== 'undefined'
    && document.querySelector('.el-message-box, [aria-modal="true"], .el-overlay-dialog, .task-picker-menu')
  ) {
    return
  }
  event.preventDefault()
  void toggleTimer()
}

watch(
  () => authStore.loginGeneration,
  async (targetGeneration) => {
    lastObservedGeneration = targetGeneration
    actionPending.value = false
    confirmingInterrupt.value = false
    suppressManualTransitionAlert = false
    suppressPhaseNotifications = true
    try {
      await pomodoroStore.initialize()
    } catch (error) {
      console.error('Failed to reload Pomodoro timer for account switch:', error)
    } finally {
      if (!isUnmounted && authStore.loginGeneration === targetGeneration) {
        suppressPhaseNotifications = false
      }
    }
  },
  { flush: 'sync' },
)

watch(
  currentPomodoro,
  (current, previous) => {
    if (
      isUnmounted
      || !pomodoroStore.isReady
      || authStore.loginGeneration !== lastObservedGeneration
      || suppressPhaseNotifications
      || suppressManualTransitionAlert
      || current <= previous
    ) {
      return
    }
    ElNotification({
      title: t({ 'zh-CN': '本轮专注完成，休息一下吧', en: 'Focus session complete. Take a break.', ja: '集中セッションが完了しました。休憩しましょう。' }),
      type: 'success',
      position: 'top-right',
    })
  },
  { flush: 'sync' },
)

watch(
  isBreakPhase,
  (isBreak, wasBreak) => {
    if (
      isUnmounted
      || !pomodoroStore.isReady
      || authStore.loginGeneration !== lastObservedGeneration
      || suppressPhaseNotifications
      || suppressManualTransitionAlert
      || !wasBreak
      || isBreak
    ) {
      return
    }
    ElNotification({
      title: t({ 'zh-CN': '休息结束，准备开始下一轮专注', en: 'Break over. Ready for the next round.', ja: '休憩が終わりました。次の集中を始めましょう。' }),
      type: 'success',
      position: 'top-right',
    })
  },
  { flush: 'sync' },
)

onMounted(async () => {
  const mountGeneration = authStore.loginGeneration
  lastObservedGeneration = mountGeneration
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleGlobalKeyDown)
  }
  try {
    await pomodoroStore.initialize()
  } catch (error) {
    console.error('Failed to restore Pomodoro timer:', error)
  } finally {
    if (!isUnmounted && authStore.loginGeneration === mountGeneration) {
      suppressPhaseNotifications = false
    }
  }
})

onUnmounted(() => {
  isUnmounted = true
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleGlobalKeyDown)
  }
})
</script>

<style scoped>
.timer-core {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-height: 0;
  position: relative;
  user-select: none;
  padding: 16px;
  box-sizing: border-box;
}

.center-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(24px, 3.4vh, 38px);
}

.timer-wrapper {
  display: flex;
  justify-content: center;
}

.controls {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 22px;
}

.ctrl-btn {
  min-width: 84px;
  height: 38px;
  padding: 0 18px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-secondary, #5C5B56);
  border-radius: 9999px;
  background: var(--surface-card, #FFFFFF);
  border: 1px solid var(--card-border-subtle, #ECEAE4);
  box-shadow: var(--card-shadow-minimal, 0 1px 3px rgba(0, 0, 0, 0.025));
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease, transform 0.14s ease;
  font-family: inherit;
}

.ctrl-btn:hover:not(:disabled) {
  border-color: var(--olive-accent, #6B7B5C);
  color: var(--ink-primary, #2C2E2B);
}

.ctrl-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.ctrl-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.main-btn {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: var(--olive-solid-bg, #6B7B5C);
  color: #FFFFFF;
  border: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 14px rgba(107, 123, 92, 0.28);
  transition: transform 0.18s cubic-bezier(0.16, 1, 0.3, 1), background-color 0.18s ease, box-shadow 0.18s ease;
  cursor: pointer;
}

.main-btn:hover:not(:disabled) {
  transform: translateY(-1px) scale(1.03);
  background: var(--olive-solid-hover, #5B6B4D);
  box-shadow: 0 6px 18px rgba(107, 123, 92, 0.35);
}

.main-btn:active:not(:disabled) {
  transform: scale(0.96);
}

.main-btn.is-break {
  background: #C89B6D;
  box-shadow: 0 4px 14px rgba(200, 155, 109, 0.28);
}

.main-btn.is-break:hover:not(:disabled) {
  background: #B98C5E;
  box-shadow: 0 6px 18px rgba(200, 155, 109, 0.36);
}

.play-icon-shift {
  margin-left: 2px;
}

@media (max-width: 960px) {
  .timer-core {
    padding: 16px 8px;
  }

  .center-block {
    gap: 22px;
  }
}
</style>
