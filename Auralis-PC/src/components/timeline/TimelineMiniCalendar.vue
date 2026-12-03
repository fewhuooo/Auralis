<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-vue'
import { locale, t } from '@/i18n'
import { dateKeyFromLocalDate, startOfWeekMonday } from '@/services/taskSchedulePlanner'

const props = defineProps<{
  modelValue: Date
  currentNow?: Date
}>()

const emit = defineEmits<{
  'select-date': [date: Date]
}>()

const displayYear = ref(props.modelValue.getFullYear())
const displayMonth = ref(props.modelValue.getMonth())

watch(
  () => props.modelValue,
  (next) => {
    displayYear.value = next.getFullYear()
    displayMonth.value = next.getMonth()
  },
)

const monthHeading = computed(() => {
  const year = displayYear.value
  const month = displayMonth.value + 1
  if (locale.value === 'en') {
    return new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' }).format(
      new Date(year, displayMonth.value, 1),
    )
  }
  return `${year}年${month}月`
})

const weekdayHeaders = computed(() => {
  if (locale.value === 'en') return ['M', 'T', 'W', 'T', 'F', 'S', 'S']
  if (locale.value === 'ja') return ['月', '火', '水', '木', '金', '土', '日']
  return ['一', '二', '三', '四', '五', '六', '日']
})

const todayKey = computed(() => dateKeyFromLocalDate(props.currentNow ?? new Date()))
const selectedKey = computed(() => dateKeyFromLocalDate(props.modelValue))
const activeWeekStartKey = computed(() => dateKeyFromLocalDate(startOfWeekMonday(props.modelValue)))

interface CalendarCell {
  date: Date
  dateKey: string
  dayNum: number
  isOutsideMonth: boolean
  isToday: boolean
  isSelected: boolean
  isInActiveWeek: boolean
}

const calendarWeeks = computed(() => {
  const firstOfMonth = new Date(displayYear.value, displayMonth.value, 1)
  const gridStart = startOfWeekMonday(firstOfMonth)
  const weeks: CalendarCell[][] = []

  for (let weekIndex = 0; weekIndex < 6; weekIndex++) {
    const row: CalendarCell[] = []
    for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
      const date = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + weekIndex * 7 + dayOffset,
        12,
        0,
        0,
        0,
      )
      const dateKey = dateKeyFromLocalDate(date)
      const weekKey = dateKeyFromLocalDate(startOfWeekMonday(date))
      row.push({
        date,
        dateKey,
        dayNum: date.getDate(),
        isOutsideMonth: date.getMonth() !== displayMonth.value,
        isToday: dateKey === todayKey.value,
        isSelected: dateKey === selectedKey.value,
        isInActiveWeek: weekKey === activeWeekStartKey.value,
      })
    }
    weeks.push(row)
  }
  return weeks
})

function shiftMonth(delta: number): void {
  const shifted = new Date(displayYear.value, displayMonth.value + delta, 1)
  displayYear.value = shifted.getFullYear()
  displayMonth.value = shifted.getMonth()
}

function handleSelectDay(cell: CalendarCell): void {
  emit('select-date', new Date(cell.date.getTime()))
}
</script>

<template>
  <section class="mini-calendar">
    <div class="mini-cal-header">
      <span class="mini-cal-title">{{ monthHeading }}</span>
      <div class="mini-cal-nav">
        <button
          type="button"
          class="mini-cal-nav-btn"
          :aria-label="t({ 'zh-CN': '上一月', en: 'Previous month', ja: '前の月' })"
          @click="shiftMonth(-1)"
        >
          <IconChevronLeft :size="14" stroke-width="2" />
        </button>
        <button
          type="button"
          class="mini-cal-nav-btn"
          :aria-label="t({ 'zh-CN': '下一月', en: 'Next month', ja: '次の月' })"
          @click="shiftMonth(1)"
        >
          <IconChevronRight :size="14" stroke-width="2" />
        </button>
      </div>
    </div>

    <div class="mini-cal-weekdays">
      <span v-for="(label, idx) in weekdayHeaders" :key="idx" class="mini-cal-weekday">
        {{ label }}
      </span>
    </div>

    <div class="mini-cal-grid">
      <div
        v-for="(week, weekIdx) in calendarWeeks"
        :key="weekIdx"
        class="mini-cal-week-row"
        :class="{ 'is-active-week': week[0]?.isInActiveWeek }"
      >
        <button
          v-for="cell in week"
          :key="cell.dateKey"
          type="button"
          class="mini-cal-day"
          :class="{
            'is-outside': cell.isOutsideMonth,
            'is-today': cell.isToday,
            'is-selected': cell.isSelected,
          }"
          @click="handleSelectDay(cell)"
        >
          <span>{{ cell.dayNum }}</span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.mini-calendar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

.mini-cal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 2px;
}

.mini-cal-title {
  font-size: var(--font-size-body-sm);
  font-weight: 600;
  color: var(--text-primary);
  letter-spacing: -0.01em;
}

.mini-cal-nav {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.mini-cal-nav-btn {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.mini-cal-nav-btn:hover {
  background: var(--border-subtle);
  color: var(--text-primary);
}

.mini-cal-weekdays {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  text-align: center;
}

.mini-cal-weekday {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-muted);
  line-height: 20px;
}

.mini-cal-grid {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mini-cal-week-row {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  border-radius: var(--radius-sm);
  padding: 1px 0;
  transition: background var(--transition-fast);
}

.mini-cal-week-row.is-active-week {
  background: rgba(139, 154, 110, 0.14);
}

.mini-cal-day {
  position: relative;
  height: 26px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.mini-cal-day.is-outside {
  color: var(--text-muted);
  opacity: 0.55;
}

.mini-cal-day:hover:not(.is-today):not(.is-selected) {
  background: rgba(139, 154, 110, 0.16);
}

.mini-cal-day.is-selected:not(.is-today) {
  background: rgba(139, 154, 110, 0.28);
  color: var(--text-primary);
  font-weight: 600;
}

.mini-cal-day.is-today {
  background: var(--color-zen-sage);
  color: var(--text-inverse);
  font-weight: 700;
}

html.dark .mini-cal-week-row.is-active-week {
  background: rgba(139, 154, 110, 0.18);
}

html.dark .mini-cal-day.is-selected:not(.is-today) {
  background: rgba(139, 154, 110, 0.34);
  color: var(--text-primary);
}
</style>
