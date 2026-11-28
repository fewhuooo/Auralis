<script setup lang="ts">
withDefaults(defineProps<{
  message?: string
  canDownload?: boolean
}>(), {
  message: '此文件暂不支持在线预览',
  canDownload: false,
})

const emit = defineEmits<{
  (event: 'download'): void
}>()
</script>

<template>
  <div class="unsupported-preview" role="status">
    <div class="unsupported-preview-icon" aria-hidden="true">⊘</div>
    <strong>{{ message }}</strong>
    <p>你仍可以下载原文件，或稍后使用支持的格式重新登记。</p>
    <button
      v-if="canDownload"
      type="button"
      class="unsupported-download-btn"
      @click="emit('download')"
    >
      下载原文件
    </button>
  </div>
</template>

<style scoped>
.unsupported-preview {
  min-height: 320px;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 10px;
  padding: 32px;
  color: var(--text-secondary, #5C5B56);
  text-align: center;
  border: 1px dashed var(--card-border-subtle, #ECEAE4);
  border-radius: 12px;
  background: var(--surface-card, #FFFFFF);
}

.unsupported-preview-icon {
  display: grid;
  width: 40px;
  height: 40px;
  place-items: center;
  border-radius: 50%;
  color: var(--ink-muted, #8A8882);
  background: var(--surface-subtle, #F4F3EF);
  font-size: 20px;
}

.unsupported-preview p {
  margin: 0;
  color: var(--ink-muted, #8A8882);
  font-size: 12.5px;
}

.unsupported-download-btn {
  margin-top: 4px;
  height: 30px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid #6B7B5C;
  background: #6B7B5C;
  color: #FFFFFF;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease;
}
.unsupported-download-btn:hover {
  background: #5B6B4D;
}

html.dark .unsupported-preview {
  background: #22211F;
  border-color: rgba(255, 255, 255, 0.08);
  color: #C4C1B8;
}
html.dark .unsupported-preview-icon {
  background: rgba(255, 255, 255, 0.06);
  color: #8E8B83;
}
html.dark .unsupported-preview p {
  color: #8E8B83;
}
html.dark .unsupported-download-btn {
  background: #5E6E4F;
  border-color: #5E6E4F;
}
html.dark .unsupported-download-btn:hover {
  background: #6D7E5C;
}
</style>
