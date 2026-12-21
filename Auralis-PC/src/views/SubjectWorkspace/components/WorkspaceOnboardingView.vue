<template>
  <div class="onboarding-workspace">
    <div class="onboarding-header">
      <div class="onboarding-emoji">
        <ElIcon :size="60">
          <component :is="getSubjectIconComponent(subjectIcon)" />
        </ElIcon>
      </div>
      <h2 class="onboarding-title">{{ t(messages.workspaceWelcome, { name: subjectName }) }}</h2>
      <p class="onboarding-subtitle">{{ subjectDescription || t(messages.workspaceDescription) }}</p>
    </div>

    <div
      class="onboarding-drag-capsule"
      :class="{ 'is-dragover': isOnboardingDragOver }"
      role="button"
      tabindex="0"
      @click="emit('openRegisterModal')"
      @keydown.enter.prevent="emit('openRegisterModal')"
      @keydown.space.prevent="emit('openRegisterModal')"
      @dragover.prevent="emit('update:isOnboardingDragOver', true)"
      @dragleave.prevent="emit('update:isOnboardingDragOver', false)"
      @drop.prevent="emit('dropFiles', $event)"
    >
      <IconUpload :size="16" :stroke-width="2" />
      <span>{{ t(messages.dropMaterials) }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ElIcon } from 'element-plus'
import { IconUpload } from '@tabler/icons-vue'
import { t } from '@/i18n'
import { getSubjectIconComponent } from '@/utils/subjectIcon'
import { messages } from '../workspaceMessages'

defineProps<{
  subjectName: string
  subjectDescription?: string
  subjectIcon?: string
  isOnboardingDragOver: boolean
}>()

const emit = defineEmits<{
  openRegisterModal: []
  'update:isOnboardingDragOver': [value: boolean]
  dropFiles: [event: DragEvent]
}>()
</script>

<style scoped>
/* ===== Onboarding (Getting Started) Workspace ===== */
.onboarding-workspace {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 32px;
  overflow-y: auto;
  text-align: center;
  background: var(--surface-card);
}

.onboarding-header {
  margin-bottom: 44px;
  max-width: 640px;
}

.onboarding-emoji {
  display: flex;
  justify-content: center;
  align-items: center;
  margin-bottom: 20px;
}

.onboarding-title {
  font-size: 24px;
  font-weight: 850;
  color: var(--text-primary);
  margin-bottom: 14px;
  letter-spacing: -0.025em;
  line-height: 1.3;
}

.onboarding-subtitle {
  font-size: 14px;
  color: var(--text-secondary);
  line-height: 1.68;
}

.onboarding-drag-capsule {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin-top: 32px;
  padding: 13px 28px;
  border-radius: var(--radius-full, 9999px);
  background: rgba(139, 154, 110, 0.08);
  color: var(--color-primary-accent, #8B9A6E);
  font-size: 13.5px;
  font-weight: 650;
  border: 1.5px dashed rgba(139, 154, 110, 0.38);
  box-shadow: 0 4px 16px -2px rgba(139, 154, 110, 0.08);
  transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
  cursor: pointer;
}

.onboarding-drag-capsule:hover,
.onboarding-drag-capsule.is-dragover {
  background: rgba(139, 154, 110, 0.15);
  border-color: var(--color-primary-accent, #8B9A6E);
  transform: translateY(-2px);
  box-shadow: 0 8px 24px -4px rgba(139, 154, 110, 0.20);
}

html.dark .onboarding-drag-capsule { background: rgba(125,147,114,0.1); border-color: rgba(125,147,114,0.3); color: #9AB08F; }
html.dark .onboarding-drag-capsule:hover,
html.dark .onboarding-drag-capsule.is-dragover { background: rgba(125,147,114,0.2); border-color: rgba(125,147,114,0.5); }
</style>
