<template>
  <div class="pomodoro-ring">
    <svg class="ring-svg" viewBox="0 0 100 100" aria-hidden="true">
      <circle
        cx="50"
        cy="50"
        r="44"
        fill="none"
        stroke-width="2.6"
        class="track-circle"
      />
      <circle
        cx="50"
        cy="50"
        r="44"
        fill="none"
        :stroke="color"
        stroke-width="3.0"
        stroke-linecap="round"
        :stroke-dasharray="circumference"
        :stroke-dashoffset="dashOffset"
        class="progress-circle"
        :class="{ 'is-running': isRunning }"
      />
    </svg>

    <div
      class="time-display"
      :class="{ 'is-running': isRunning }"
      role="button"
      tabindex="0"
      :title="actionHint"
      :aria-label="actionHint"
      @click="emit('center-click')"
      @keydown.enter.prevent="emit('center-click')"
      @keydown.space.prevent="emit('center-click')"
    >
      <span class="time-text" :class="{ 'is-long-time': isLongTime }">{{ formattedTime }}</span>
      <span v-if="phaseLabel" class="ring-phase-caption">{{ phaseLabel }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  totalSeconds: number
  remainingSeconds: number
  isRunning: boolean
  color: string
  phaseLabel?: string
  actionHint?: string
}>()

const emit = defineEmits<{
  (event: 'center-click'): void
}>()

const circumference = 2 * Math.PI * 44

const dashOffset = computed(() => {
  const progress = props.totalSeconds > 0
    ? Math.min(1, Math.max(0, props.remainingSeconds / props.totalSeconds))
    : 0
  return circumference * (1 - progress)
})

const formattedTime = computed(() => {
  const clamped = Math.max(0, Math.floor(props.remainingSeconds))
  const m = Math.floor(clamped / 60)
  const s = clamped % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
})

const isLongTime = computed(() => formattedTime.value.length > 5)
</script>

<style scoped>
.pomodoro-ring {
  position: relative;
  width: clamp(270px, min(48vh, 36vw), 400px);
  height: auto;
  aspect-ratio: 1 / 1;
  display: flex;
  align-items: center;
  justify-content: center;
  user-select: none;
}

.ring-svg {
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
  overflow: visible;
  pointer-events: none;
}

.track-circle {
  stroke: rgba(139, 154, 110, 0.14);
  transition: stroke 0.25s ease;
}

.progress-circle {
  transition: stroke-dashoffset 0.25s ease, stroke 0.25s ease, filter 0.25s ease;
}

.progress-circle.is-running {
  transition: stroke-dashoffset 1s linear, stroke 0.25s ease, filter 0.25s ease;
  filter: drop-shadow(0 0 5px rgba(107, 123, 92, 0.3));
}

.time-display {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 50%;
  cursor: pointer;
  transition: background-color 0.2s ease, transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  outline: none;
}

.time-display:hover {
  transform: scale(1.01);
}

.time-display:focus-visible {
  box-shadow: 0 0 0 2px var(--olive-accent, #6B7B5C);
}

.time-text {
  font-size: clamp(60px, min(8vh, 5.8vw), 86px);
  font-weight: 700;
  color: var(--ink-primary, #2C2E2B);
  letter-spacing: -2.4px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum' 1;
  transition: color 0.25s ease, font-size 0.18s ease;
}

.time-text.is-long-time {
  font-size: clamp(48px, min(6.6vh, 4.8vw), 70px);
  letter-spacing: -1.8px;
}

.ring-phase-caption {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--ink-muted, #8A8882);
  letter-spacing: 0.4px;
  line-height: 1.2;
}

html.dark .track-circle {
  stroke: rgba(139, 154, 110, 0.18);
}

html.dark .progress-circle.is-running {
  filter: drop-shadow(0 0 6px rgba(139, 154, 110, 0.42));
}
</style>
