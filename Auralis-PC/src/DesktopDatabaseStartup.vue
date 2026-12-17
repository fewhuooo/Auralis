<template>
  <StartupSplashScreen
    stage="database"
    :failed="failed"
    :error-title="t(failureKind === 'database' ? messages.failed : messages.appFailed)"
    :error-message="t(failureKind === 'database' ? messages.waiting : messages.appWaiting)"
    :retry-label="t(messages.retry)"
    @retry="failed && !running && initialize()"
  />
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { t } from '@/i18n'
import { recoverFromDynamicImportError } from '@/router/routePreload'
import StartupSplashScreen from '@/components/StartupSplashScreen.vue'

const props = defineProps<{
  onReady?: () => Promise<void> | void
}>()

const messages = {
  retry: { 'zh-CN': '重试', en: 'Retry', ja: '再試行' },
  waiting: { 'zh-CN': '应用将在本地数据库就绪后启动。', en: 'The app will start when the local database is ready.', ja: 'ローカルデータベースの準備ができ次第、アプリが起動します。' },
  failed: { 'zh-CN': '无法打开本地数据库', en: 'Unable to open the local database', ja: 'ローカルデータベースを開けません' },
  appWaiting: { 'zh-CN': '应用界面加载失败，请重试。', en: 'The application interface failed to load. Please retry.', ja: 'アプリ画面の読み込みに失敗しました。再試行してください。' },
  appFailed: { 'zh-CN': '无法启动应用', en: 'Unable to start the application', ja: 'アプリを起動できません' },
}

const failed = ref(false)
const running = ref(false)
const failureKind = ref<'database' | 'app'>('database')

async function initialize(): Promise<void> {
  if (running.value) return
  running.value = true
  failed.value = false
  try {
    try {
      const { localDb } = await import('@/services/localDb')
      await localDb.init()
    } catch (error) {
      console.error('[SQLite PC] Local database startup failed', error)
      failureKind.value = 'database'
      failed.value = true
      return
    }
    try {
      await props.onReady?.()
    } catch (error) {
      console.error('[App Startup] Application mount failed', error)
      const currentTarget = typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.search}${window.location.hash}`
        : '/'
      if (recoverFromDynamicImportError(error, currentTarget)) return
      failureKind.value = 'app'
      failed.value = true
    }
  } finally {
    running.value = false
  }
}

onMounted(initialize)
</script>
