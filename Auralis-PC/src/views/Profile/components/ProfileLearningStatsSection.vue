<template>
  <div class="learning-stats-stack">
    <section class="left-section-card study-stats-card" aria-labelledby="profile-metrics-title">
      <div class="left-card-header">
        <h3 id="profile-metrics-title" class="left-card-title">{{ t(profileMessages.learningMetrics) }}</h3>
        <button
          type="button"
          class="icon-action-btn"
          :disabled="loading"
          :title="t(profileMessages.refresh)"
          :aria-label="t(profileMessages.refresh)"
          @click="emit('refresh')"
        >
          <IconRefresh :size="14" :stroke-width="2" :class="{ 'is-spinning': loading }" />
        </button>
      </div>

      <div v-if="statsError" class="inline-error-banner" role="alert">
        <span class="inline-error-text">{{ statsError }}</span>
        <button type="button" class="inline-retry-btn" :disabled="loading" @click="emit('refresh')">
          {{ t(profileMessages.retry) }}
        </button>
      </div>

      <div class="stats-grid">
        <div v-for="s in coreStats" :key="s.id" class="stat-cell">
          <div class="stat-top">
            <div class="stat-icon-wrap" aria-hidden="true">
              <component :is="s.icon" :size="14" :stroke-width="2" class="stat-icon" />
            </div>
            <span class="stat-label">{{ t(s.label) }}</span>
          </div>
          <span class="stat-value" :class="{ accent: s.accent }">{{ s.value }}</span>
        </div>
      </div>
    </section>

    <section class="left-section-card subject-dist-card" aria-labelledby="profile-subjects-title">
      <div class="left-card-header">
        <h3 id="profile-subjects-title" class="left-card-title">{{ t(profileMessages.subjectDistribution) }}</h3>
      </div>
      <div v-if="subjects.length === 0" class="no-data-hint">
        {{ t(profileMessages.noSubjectData) }}
      </div>
      <div v-else class="subject-list">
        <div v-for="sub in subjects" :key="sub.id" class="subject-row">
          <span class="subject-dot" :style="{ backgroundColor: sub.color }"></span>
          <span class="subject-name" :title="sub.name">{{ sub.name }}</span>
          <div class="subject-bar-bg" aria-hidden="true">
            <div class="subject-bar-fill" :style="{ width: `${sub.pct}%`, backgroundColor: sub.color }"></div>
          </div>
          <span class="subject-count-badge">{{ t(profileMessages.blockCount, { count: sub.count }) }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { IconRefresh } from '@tabler/icons-vue'
import { t } from '@/i18n'
import { profileMessages } from '../profileMessages'
import type { CoreStatItem, SubjectDistributionItem } from '../useProfileStats'

defineProps<{
  coreStats: CoreStatItem[]
  subjects: SubjectDistributionItem[]
  statsError: string | null
  loading: boolean
}>()

const emit = defineEmits<{
  refresh: []
}>()
</script>

<style scoped>
.learning-stats-stack {
  display: flex;
  flex-direction: column;
  gap: calc(16px - var(--layout-gap-reduction, 0px));
  min-width: 0;
}

.left-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.left-card-title {
  margin: 0;
  font-size: calc(14px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.stat-cell {
  background: var(--surface-subtle);
  border: none;
  border-radius: 10px;
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.stat-cell:last-child:nth-child(odd) {
  grid-column: 1 / -1;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
}

.stat-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.stat-icon-wrap {
  width: auto;
  height: auto;
  border-radius: 0;
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--olive-accent);
  flex-shrink: 0;
}

.stat-icon {
  color: var(--olive-accent);
}

.stat-label {
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  color: var(--ink-muted);
}

.stat-value {
  font-size: calc(20px + var(--ui-font-size-adjustment, 0px));
  font-weight: 650;
  color: var(--ink-primary);
  line-height: 1.1;
  letter-spacing: -0.015em;
  font-variant-numeric: tabular-nums;
}

.stat-value.accent {
  color: var(--accent-text-emphasis);
}

.no-data-hint {
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  color: var(--ink-muted);
  text-align: center;
  padding: 10px 0;
}

.subject-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.subject-row {
  display: grid;
  grid-template-columns: 8px minmax(88px, 118px) minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
}

.subject-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.subject-name {
  width: auto;
  min-width: 0;
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  color: var(--ink-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subject-bar-bg {
  width: 100%;
  height: 5px;
  background: var(--bar-track);
  border-radius: 999px;
  overflow: hidden;
}

.subject-bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.35s ease;
}

.subject-count-badge {
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
  min-width: 40px;
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
</style>
