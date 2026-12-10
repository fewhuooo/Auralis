<template>
  <ModalShell
    :model-value="modelValue"
    :title="t(messages.title)"
    :aria-label="t(messages.title)"
    :prevent-close="submitting"
    size="sm"
    @update:model-value="handleModelValueUpdate"
  >
    <template #title>
      <span class="pwd-title">{{ t(messages.title) }}</span>
    </template>

    <div class="change-password-form">
      <div class="security-tip">
        <IconKey :size="15" :stroke-width="1.8" />
        <span>{{ t(messages.lengthRule) }}</span>
      </div>

      <div class="modal-form-group">
        <label class="modal-form-label" for="pwd-current">{{ t(messages.currentPassword) }} <span class="required">*</span></label>
        <div class="pwd-input-wrap">
          <input
            id="pwd-current"
            v-model="form.oldPassword"
            :type="showOldPassword ? 'text' : 'password'"
            class="modal-form-input"
            autocomplete="current-password"
            :placeholder="t(messages.currentPlaceholder)"
            :disabled="submitting"
            autofocus
            @input="clearError"
          />
          <button
            type="button"
            class="pwd-eye-btn"
            :disabled="submitting"
            :aria-label="t(showOldPassword ? messages.hidePassword : messages.showPassword)"
            @click="showOldPassword = !showOldPassword"
          >
            <IconEyeOff v-if="showOldPassword" :size="15" :stroke-width="1.9" />
            <IconEye v-else :size="15" :stroke-width="1.9" />
          </button>
        </div>
      </div>

      <div class="modal-form-group">
        <label class="modal-form-label" for="pwd-new">{{ t(messages.newPassword) }} <span class="required">*</span></label>
        <div class="pwd-input-wrap">
          <input
            id="pwd-new"
            v-model="form.newPassword"
            :type="showNewPassword ? 'text' : 'password'"
            class="modal-form-input"
            autocomplete="new-password"
            :placeholder="t(messages.newPlaceholder)"
            :disabled="submitting"
            @input="clearError"
          />
          <button
            type="button"
            class="pwd-eye-btn"
            :disabled="submitting"
            :aria-label="t(showNewPassword ? messages.hidePassword : messages.showPassword)"
            @click="showNewPassword = !showNewPassword"
          >
            <IconEyeOff v-if="showNewPassword" :size="15" :stroke-width="1.9" />
            <IconEye v-else :size="15" :stroke-width="1.9" />
          </button>
        </div>
      </div>

      <div class="modal-form-group">
        <label class="modal-form-label" for="pwd-confirm">{{ t(messages.confirmPassword) }} <span class="required">*</span></label>
        <div class="pwd-input-wrap">
          <input
            id="pwd-confirm"
            v-model="form.confirmPassword"
            :type="showConfirmPassword ? 'text' : 'password'"
            class="modal-form-input"
            autocomplete="new-password"
            :placeholder="t(messages.confirmPlaceholder)"
            :disabled="submitting"
            @keydown.enter="!$event.isComposing && handleSubmit()"
            @input="clearError"
          />
          <button
            type="button"
            class="pwd-eye-btn"
            :disabled="submitting"
            :aria-label="t(showConfirmPassword ? messages.hidePassword : messages.showPassword)"
            @click="showConfirmPassword = !showConfirmPassword"
          >
            <IconEyeOff v-if="showConfirmPassword" :size="15" :stroke-width="1.9" />
            <IconEye v-else :size="15" :stroke-width="1.9" />
          </button>
        </div>
      </div>

      <div v-if="displayError" class="error-tip" role="alert">
        <IconAlertCircle :size="14" :stroke-width="2" />
        <span>{{ displayError }}</span>
      </div>
    </div>

    <template #footer>
      <button type="button" class="modal-btn modal-btn-secondary" :disabled="submitting" @click="handleClose">{{ t(messages.cancel) }}</button>
      <button
        type="button"
        class="modal-btn modal-btn-primary"
        :disabled="submitting"
        @click="handleSubmit"
      >
        {{ t(submitting ? messages.saving : messages.submit) }}
      </button>
    </template>
  </ModalShell>
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { t, type Message } from '@/i18n'
import { validateNewPassword } from '@/utils/passwordPolicy'
import { IconKey, IconAlertCircle, IconEye, IconEyeOff } from '@tabler/icons-vue'
import ModalShell from '@/components/modal/ModalShell.vue'

const messages = {
  title: { 'zh-CN': '修改登录密码', en: 'Change password', ja: 'パスワードを変更' },
  lengthRule: {
    'zh-CN': '新密码至少 8 位，包含大写字母、小写字母和符号',
    en: 'Use at least 8 characters with an uppercase letter, a lowercase letter, and a symbol',
    ja: '新しいパスワードは8文字以上で、大文字・小文字・記号を含めてください',
  },
  passwordRequirements: {
    'zh-CN': '新密码至少 8 位，且包含大写字母、小写字母和符号',
    en: 'Use at least 8 characters with an uppercase letter, a lowercase letter, and a symbol',
    ja: '新しいパスワードは8文字以上で、大文字・小文字・記号を含めてください',
  },
  passwordTooLong: { 'zh-CN': '密码太长，请缩短后重试。', en: 'Your password is too long. Shorten it and try again.', ja: 'パスワードが長すぎます。短くしてもう一度お試しください。' },
  currentPassword: { 'zh-CN': '原密码', en: 'Current password', ja: '現在のパスワード' },
  currentPlaceholder: { 'zh-CN': '请输入当前正在使用的密码', en: 'Enter your current password', ja: '現在のパスワードを入力' },
  newPassword: { 'zh-CN': '新密码', en: 'New password', ja: '新しいパスワード' },
  newPlaceholder: { 'zh-CN': '请输入新密码', en: 'Enter a new password', ja: '新しいパスワードを入力' },
  confirmPassword: { 'zh-CN': '确认新密码', en: 'Confirm new password', ja: '新しいパスワードの確認' },
  confirmPlaceholder: { 'zh-CN': '请再次输入新密码核对', en: 'Re-enter the new password', ja: '新しいパスワードを再入力' },
  showPassword: { 'zh-CN': '显示密码', en: 'Show password', ja: 'パスワードを表示' },
  hidePassword: { 'zh-CN': '隐藏密码', en: 'Hide password', ja: 'パスワードを非表示' },
  cancel: { 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' },
  saving: { 'zh-CN': '保存中...', en: 'Saving…', ja: '保存中…' },
  submit: { 'zh-CN': '确认修改', en: 'Change password', ja: '変更する' },
  currentRequired: { 'zh-CN': '请输入原密码', en: 'Enter your current password', ja: '現在のパスワードを入力してください' },
  passwordMismatch: { 'zh-CN': '两次输入的新密码不一致', en: 'The new passwords do not match', ja: '新しいパスワードが一致しません' },
  passwordUnchanged: { 'zh-CN': '新密码不能与原密码相同', en: 'Choose a password different from your current one', ja: '現在とは異なるパスワードを設定してください' },
} satisfies Record<string, Message>

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    submitting?: boolean
    errorMessage?: string
  }>(),
  {
    submitting: false,
    errorMessage: '',
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'submit', payload: { oldPassword: string; newPassword: string }): void
  (e: 'cancel'): void
  (e: 'clear-error'): void
}>()

const form = reactive({
  oldPassword: '',
  newPassword: '',
  confirmPassword: '',
})

const showOldPassword = ref(false)
const showNewPassword = ref(false)
const showConfirmPassword = ref(false)
const localError = ref<Message | null>(null)

const displayError = computed(() => {
  return localError.value ? t(localError.value) : props.errorMessage
})

const clearError = () => {
  localError.value = null
  if (props.errorMessage) {
    emit('clear-error')
  }
}

const resetForm = () => {
  form.oldPassword = ''
  form.newPassword = ''
  form.confirmPassword = ''
  showOldPassword.value = false
  showNewPassword.value = false
  showConfirmPassword.value = false
  localError.value = null
}

watch(
  () => props.modelValue,
  () => {
    resetForm()
  }
)

onUnmounted(() => {
  resetForm()
})

const handleModelValueUpdate = (visible: boolean) => {
  if (!visible && props.submitting) return
  emit('update:modelValue', visible)
  if (!visible) {
    emit('cancel')
  }
}

const handleClose = () => {
  if (props.submitting) return
  emit('update:modelValue', false)
  emit('cancel')
}

const handleSubmit = () => {
  if (props.submitting) return
  localError.value = null
  if (!form.oldPassword) {
    localError.value = messages.currentRequired
    return
  }
  const passwordError = validateNewPassword(form.newPassword)
  if (passwordError === 'requirements') {
    localError.value = messages.passwordRequirements
    return
  }
  if (passwordError === 'tooLong') {
    localError.value = messages.passwordTooLong
    return
  }
  if (form.newPassword !== form.confirmPassword) {
    localError.value = messages.passwordMismatch
    return
  }
  if (form.oldPassword === form.newPassword) {
    localError.value = messages.passwordUnchanged
    return
  }

  emit('submit', {
    oldPassword: form.oldPassword,
    newPassword: form.newPassword,
  })
}
</script>

<style scoped>
.pwd-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--text-primary, #1C1C1A);
  letter-spacing: -0.02em;
}

html.dark .pwd-title {
  color: #ECEAE4;
}

.change-password-form {
  display: flex;
  flex-direction: column;
}

.pwd-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.pwd-input-wrap .modal-form-input {
  width: 100%;
  padding-right: 36px;
}

.pwd-eye-btn {
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted, #686862);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.pwd-eye-btn:hover {
  background: rgba(17, 17, 15, 0.06);
  color: var(--text-primary, #1A1A18);
}

html.dark .pwd-eye-btn {
  color: #9B9A93;
}

html.dark .pwd-eye-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ECEAE4;
}

.security-tip {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-radius: var(--radius-md, 10px);
  background: rgba(107, 123, 92, 0.12);
  color: #6B7B5C;
  font-size: 13px;
  font-weight: 500;
  margin-bottom: 20px;
  line-height: 1.5;
}

html.dark .security-tip {
  background: rgba(141, 161, 123, 0.16);
  color: #8DA17B;
}

.error-tip {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #C2413E;
  margin-top: 8px;
  padding: 10px 14px;
  border-radius: var(--radius-md, 10px);
  background: rgba(217, 83, 79, 0.08);
  border: 1px solid rgba(217, 83, 79, 0.18);
}

html.dark .error-tip {
  background: rgba(217, 83, 79, 0.14);
  border-color: rgba(217, 83, 79, 0.25);
  color: #F87171;
}
</style>
