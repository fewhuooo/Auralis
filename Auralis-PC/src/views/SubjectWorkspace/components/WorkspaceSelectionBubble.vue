<template>
  <Teleport to="body">
    <Transition name="selection-bubble-pop">
      <div
        v-if="selectedText && selectionPosition"
        class="selection-actions floating-selection-bubble"
        :style="{
          top: `${selectionPosition.top}px`,
          left: `${selectionPosition.left}px`,
          transform: selectionPosition.showBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
        }"
        role="toolbar"
        :aria-label="t(messages.selectionActions)"
        @mousedown.stop.prevent
      >
        <span class="selection-summary">{{ t(messages.selectionLength, { count: selectedText.length }) }}</span>
        <span class="selection-divider" aria-hidden="true"></span>
        <button type="button" class="selection-btn action-quote" @click="emit('addToChat')">
          <IconMessageCircle :size="13" :stroke-width="2" />
          <span>{{ t(selectionScope === 'chat' ? messages.addToNextQuestion : messages.addToQuestion) }}</span>
        </button>
        <button type="button" class="selection-btn action-save" @click="emit('saveSelection')">
          <IconNotes :size="13" :stroke-width="2" />
          <span>{{ t(messages.saveAsBlock) }}</span>
        </button>
        <button type="button" class="selection-btn action-task" @click="emit('createTask')">
          <IconCalendarPlus :size="13" :stroke-width="2" />
          <span>{{ t(messages.createTaskAction) }}</span>
        </button>
        <button type="button" class="selection-dismiss" :aria-label="t(messages.clearSelection)" :title="t(messages.clearSelection)" @click="emit('clear')">
          <IconX :size="13" />
        </button>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { IconCalendarPlus, IconMessageCircle, IconNotes, IconX } from '@tabler/icons-vue'
import { messages } from '../workspaceMessages'

defineProps<{
  selectedText: string
  selectionPosition: { top: number; left: number; showBelow: boolean } | null
  selectionScope: 'preview' | 'chat' | null
}>()

const emit = defineEmits<{
  addToChat: []
  saveSelection: []
  createTask: []
  clear: []
}>()
</script>

<style scoped>
.selection-actions.floating-selection-bubble {
  position: fixed;
  z-index: 100;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px;
  border: 0.5px solid rgba(139, 154, 110, 0.28);
  border-radius: var(--radius-full, 9999px);
  background: var(--color-bg-primary, #FFFFFF);
  box-shadow: 0 12px 32px -4px rgba(0, 0, 0, 0.12), 0 4px 12px rgba(139, 154, 110, 0.18);
  backdrop-filter: blur(14px) saturate(180%);
  user-select: none;
  white-space: nowrap;
  pointer-events: auto;
  transition: opacity 0.18s cubic-bezier(0.16, 1, 0.3, 1);
  animation: bubble-spring-pop 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes bubble-spring-pop {
  from { opacity: 0; transform: scale(0.92) translateY(6px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}

html.dark .selection-actions.floating-selection-bubble {
  background: #1C1E1B;
  border-color: rgba(163, 177, 155, 0.3);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55), 0 4px 12px rgba(163, 177, 155, 0.15);
}

.selection-actions .selection-summary {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 550;
  padding: 0 4px 0 4px;
  font-feature-settings: "tnum";
}

.selection-actions .selection-divider {
  width: 1px;
  height: 14px;
  background: rgba(139, 154, 110, 0.2);
}

html.dark .selection-actions .selection-divider {
  background: color-mix(in srgb, var(--color-primary-accent, #8B9A6E) 8%, rgba(0, 0, 0, 0.03));
  color: var(--text-secondary);
}

.selection-actions .selection-btn {
  border: none;
  border-radius: var(--radius-full, 9999px);
  padding: 5px 12px;
  background: rgba(139, 154, 110, 0.12);
  color: var(--text-primary);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.selection-actions .selection-btn:hover {
  background: var(--color-primary-accent, #8B9A6E);
  color: #FFFFFF;
  transform: translateY(-0.5px);
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.35);
}

.selection-actions .selection-btn:active {
  transform: scale(0.95);
}

.selection-actions .selection-dismiss {
  border: none;
  border-radius: 50%;
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
  transition: all 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}

.selection-actions .selection-dismiss:hover {
  background: rgba(0, 0, 0, 0.05);
  color: var(--text-primary);
  transform: scale(1.1);
}

html.dark .selection-actions .selection-dismiss:hover {
  background: color-mix(in srgb, var(--color-primary-accent, #8B9A6E) 8%, rgba(0, 0, 0, 0.03));
  color: var(--text-secondary);
}

.selection-bubble-pop-enter-active,
.selection-bubble-pop-leave-active {
  transition: opacity 0.18s cubic-bezier(0.16, 1, 0.3, 1), transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}
.selection-bubble-pop-enter-from,
.selection-bubble-pop-leave-to {
  opacity: 0;
  transform: translate(-50%, -85%) scale(0.95);
}
</style>
