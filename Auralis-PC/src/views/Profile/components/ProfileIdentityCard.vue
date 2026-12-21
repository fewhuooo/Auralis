<template>
  <div class="user-profile-card">
    <button
      type="button"
      class="avatar-wrap"
      :disabled="isAvatarBusy"
      :title="t(profileMessages.changeAvatarTitle)"
      :aria-label="t(profileMessages.changeAvatarTitle)"
      @click="emit('changeAvatar')"
    >
      <img v-if="userAvatarUrl" :src="userAvatarUrl" class="user-avatar-img" :alt="t(profileMessages.avatar)" />
      <div v-else class="user-avatar">{{ userInitial }}</div>
      <div class="avatar-hover-overlay" aria-hidden="true">
        <IconCamera :size="14" />
      </div>
    </button>
    <div class="user-profile-meta">
      <h2 class="user-name" :title="accountName">{{ accountName }}</h2>
      <div class="user-badges">
        <span class="user-streak-pill">
          <IconFlame :size="13" :stroke-width="2.1" class="streak-icon" aria-hidden="true" />
          <span>{{ t(profileMessages.focusDays, { count: continuousStudyDays }) }}</span>
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { IconCamera, IconFlame } from '@tabler/icons-vue'
import { t } from '@/i18n'
import { profileMessages } from '../profileMessages'

defineProps<{
  accountName: string
  userInitial: string
  userAvatarUrl: string
  continuousStudyDays: number
  isAvatarBusy: boolean
}>()

const emit = defineEmits<{
  changeAvatar: []
}>()
</script>

<style scoped>
.user-profile-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 2px 2px 6px;
  background: transparent;
  border: none;
  border-radius: 0;
}

.avatar-wrap {
  position: relative;
  width: 54px;
  height: 54px;
  padding: 0;
  border: none;
  background: transparent;
  flex-shrink: 0;
  cursor: pointer;
  border-radius: 50%;
  box-shadow: 0 0 0 2px var(--color-primary-light);
  transition: box-shadow 0.16s ease, opacity 0.16s ease;
}

.avatar-wrap:hover:not(:disabled) {
  box-shadow: 0 0 0 3px var(--olive-accent);
}

.avatar-wrap:disabled {
  opacity: 0.6;
  cursor: wait;
}

.avatar-wrap:focus-visible {
  outline: 2px solid var(--olive-accent);
  outline-offset: 2px;
}

.user-avatar-img {
  width: 54px;
  height: 54px;
  border-radius: 50%;
  object-fit: cover;
  display: block;
}

.user-avatar {
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background: var(--olive-solid-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: calc(20px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: #FFFFFF;
}

.avatar-hover-overlay {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: rgba(17, 17, 15, 0.48);
  color: #FFFFFF;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.16s ease;
  pointer-events: none;
}

.avatar-wrap:hover:not(:disabled) .avatar-hover-overlay,
.avatar-wrap:focus-visible .avatar-hover-overlay {
  opacity: 1;
}

.user-profile-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.user-name {
  margin: 0;
  font-size: calc(22px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
  letter-spacing: 0.015em;
  line-height: 1.2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.user-streak-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: var(--due-tint);
  border: none;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: calc(11.5px + var(--ui-font-size-adjustment, 0px));
  color: var(--due-accent);
  font-weight: 500;
}

.streak-icon {
  color: var(--due-accent);
}
</style>
