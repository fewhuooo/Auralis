<template>
  <ModalShell
    :model-value="modelValue"
    :aria-label="t(messages.title)"
    size="sm"
    :show-close-button="false"
    custom-class="not-ready-shell"
    @update:model-value="(visible) => !visible && emit('cancel')"
  >
    <div class="not-ready-dialog">
      <div class="not-ready-icon" aria-hidden="true">⏳</div>
      <h3 id="not-ready-title">{{ t(messages.title) }}</h3>
      <p>{{ t(messages.description, { name: fileName }) }}</p>
      <div class="not-ready-actions">
        <button type="button" class="modal-btn modal-btn-secondary" @click="emit('cancel')">
          {{ t(messages.later) }}
        </button>
        <button type="button" class="modal-btn modal-btn-primary" @click="emit('go-profile')">
          {{ t(messages.viewProgress) }}
        </button>
      </div>
    </div>
  </ModalShell>
</template>

<script setup lang="ts">
import ModalShell from '@/components/modal/ModalShell.vue'
import { t, type Message } from '@/i18n'

defineProps<{ modelValue: boolean; fileName: string }>()
const emit = defineEmits<{ (event: 'cancel'): void; (event: 'go-profile'): void }>()

const messages = {
  title: {
    'zh-CN': '文件正在处理',
    en: 'Processing file',
    ja: 'ファイルを処理中',
  },
  description: {
    'zh-CN': '“{name}”处理完成后即可使用智能问答与检索。你可以在资料库中查看进度。',
    en: 'AI chat and search will be ready once "{name}" finishes processing. You can check progress in Assets.',
    ja: '「{name}」の処理が完了すると、AIチャットと検索が利用できるようになります。資料ライブラリで進捗を確認できます。',
  },
  later: {
    'zh-CN': '稍后再说',
    en: 'Later',
    ja: 'あとで',
  },
  viewProgress: {
    'zh-CN': '查看处理进度',
    en: 'View progress',
    ja: '進捗を確認',
  },
} satisfies Record<string, Message>
</script>

<style scoped>
.not-ready-dialog {
  text-align: center;
  padding: 6px 4px;
}
.not-ready-icon {
  margin-bottom: 8px;
  font-size: 26px;
}
.not-ready-dialog h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 18px;
}
.not-ready-dialog p {
  margin: 10px 0 22px;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.7;
}
.not-ready-actions {
  display: flex;
  justify-content: center;
  gap: 10px;
}
</style>
