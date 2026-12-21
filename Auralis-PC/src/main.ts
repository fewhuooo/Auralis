import { createApp } from 'vue'
import { createPinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'
import { useSettingsStore } from '@/store/useSettingsStore'
import { applyPersistedThemeEarly } from '@/services/startupTheme'
import './i18n'

// Global styles
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/inter'
import '@fontsource-variable/fira-code'
import './styles/index.css'
import 'katex/dist/katex.min.css'
import 'element-plus/theme-chalk/el-overlay.css'
import 'element-plus/theme-chalk/el-message.css'
import 'element-plus/theme-chalk/el-notification.css'
import 'element-plus/theme-chalk/el-message-box.css'
import 'element-plus/theme-chalk/el-icon.css'
import 'element-plus/theme-chalk/dark/css-vars.css' // Element Plus dark mode

async function mountApp(startup?: ReturnType<typeof createApp>): Promise<void> {
  const [{ default: App }, { default: router }] = await Promise.all([
    import('./App.vue'),
    import('./router'),
  ])

  const app = createApp(App)
  const pinia = createPinia()
  pinia.use(piniaPluginPersistedstate)
  app.use(pinia)
  useSettingsStore(pinia)
  app.use(router)
  try {
    await router.isReady()
  } catch (error) {
    console.error('[Router] Initial route resolution failed', error)
  }
  startup?.unmount()
  app.mount('#app')
}

async function start(): Promise<void> {
  applyPersistedThemeEarly()

  const { default: DesktopDatabaseStartup } = await import('./DesktopDatabaseStartup.vue')
  const startup = createApp(DesktopDatabaseStartup, { onReady: () => mountApp(startup) })
  startup.mount('#app')
}

void start().catch((error) => {
  console.error('[App Startup] Fatal bootstrap failure', error)
})
