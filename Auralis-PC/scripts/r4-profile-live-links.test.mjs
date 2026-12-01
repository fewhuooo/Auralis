import assert from 'node:assert/strict'
import axios from 'axios'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { t } from '../src/i18n.ts'
import { profileMessages } from '../src/views/Profile/profileMessages.ts'
import { validateNewPassword } from '../src/utils/passwordPolicy.ts'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { computed, reactive, ref, watch } from 'vue'

test('aiClient defines and exports normalizeProvider, listAiModels, and testAiConnection', async () => {
  const aiClientSource = await readFile(new URL('../src/api/aiClient.ts', import.meta.url), 'utf8')
  const schemaSource = await readFile(new URL('../src/api/generated/schema.ts', import.meta.url), 'utf8')
  const settingsSchema = schemaSource.slice(schemaSource.indexOf('AiSettingsCommand: {'), schemaSource.indexOf('AiSettingsView: {'))
  const connectionSchema = schemaSource.slice(schemaSource.indexOf('AiConnectionTestView: {'), schemaSource.indexOf('AiMessageCommand: {'))

  assert.match(aiClientSource, /export\s+function\s+normalizeProvider\(/, 'Must export normalizeProvider')
  assert.match(aiClientSource, /export\s+function\s+listAiModels\(/, 'Must export listAiModels')
  assert.match(aiClientSource, /export\s+function\s+testAiConnection\(/, 'Must export testAiConnection')
  assert.match(aiClientSource, /'DEEPSEEK'/, 'Must define DEEPSEEK canonical provider')
  assert.match(aiClientSource, /'SILICONFLOW'/, 'Must define SILICONFLOW canonical provider')
  assert.match(aiClientSource, /'OPENAI_COMPATIBLE'/, 'Must define OPENAI_COMPATIBLE canonical provider')
  assert.match(aiClientSource, /AiSettingsCommand\s*=\s*components\['schemas'\]\['AiSettingsCommand'\]/, 'AI settings request must use the generated contract')
  assert.doesNotMatch(settingsSchema, /embeddingModel/, 'AI settings contract must not include the user-managed embedding field')
  assert.match(connectionSchema, /chatModel\?:\s*string/, 'Connection test response must expose the tested chat model')
  assert.doesNotMatch(aiClientSource, /modelCount/, 'Connection test type must not depend on model discovery')
})

test('Profile connects real identity endpoints for avatar and password change', async () => {
  const [profileSource, passwordDialog] = await Promise.all([
    readFile(new URL('../src/views/Profile/index.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/profile/ChangePasswordDialog.vue', import.meta.url), 'utf8'),
  ])

  // Avatar: store encapsulates server upload/reset/fetch and never uses localStorage for avatar data
  assert.match(profileSource, /useAuthApi\.getAvatarBlob\(\)/, 'Must document store avatar blob sync')
  assert.match(profileSource, /authStore\.uploadAvatar\(file\)/, 'Must delegate avatar upload to authStore')
  assert.match(profileSource, /authStore\.resetAvatar\(\)/, 'Must delegate avatar reset to authStore')
  assert.doesNotMatch(profileSource, /localStorage\.(getItem|setItem)\(['"]auralis_user_avatar['"]/, 'Must not store avatar in localStorage')

  assert.match(profileSource, /const accountName = computed\(\(\) => authStore\.username/, 'Profile displays the login username')
  assert.doesNotMatch(profileSource, /useAuthApi\.updateProfile\(/, 'Profile has no display-name editing action')

  assert.match(passwordDialog, /validateNewPassword\(form\.newPassword\)/, 'The password dialog uses the shared password policy')
  assert.match(passwordDialog, /messages\.passwordRequirements/, 'The password dialog explains the composition requirements')
  assert.match(profileSource, /useAuthApi\.changePassword\(\{/, 'Must call changePassword')
})

test('new passwords require eight characters, uppercase, lowercase, and punctuation or symbols within 72 UTF-8 bytes', async () => {
  const { validateNewPassword } = await import('../src/utils/passwordPolicy.ts')

  assert.equal(validateNewPassword('Aa!bcdef'), null, 'An eight character password without digits is valid')
  assert.equal(validateNewPassword('Aa!\nbcde'), null, 'A newline may appear alongside the required character classes')
  assert.equal(validateNewPassword('Aa bcdef'), 'requirements', 'Whitespace does not count as a symbol')
  assert.equal(validateNewPassword('Aa汉字abcd'), 'requirements', 'Letters alone do not count as a symbol')
  assert.equal(validateNewPassword('abcdefgh!'), 'requirements', 'An uppercase letter is required')
  assert.equal(validateNewPassword('ABCDEFGH!'), 'requirements', 'A lowercase letter is required')
  assert.equal(validateNewPassword('Abcdefgh'), 'requirements', 'A punctuation or symbol character is required')
  assert.equal(validateNewPassword(`Aa!${'b'.repeat(70)}`), 'tooLong', 'Passwords over 72 UTF-8 bytes are rejected')
})

test('avatar blob request accepts PNG success and Problem Details errors', async () => {
  const [authApiSource, requestSource] = await Promise.all([
    readFile(new URL('../src/api/useAuthApi.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/api/request.ts', import.meta.url), 'utf8'),
  ])
  const avatarMethod = authApiSource.match(/getAvatarBlob\(\): Promise<Blob>\s*\{([\s\S]*?)\n\s*\},/)?.[1]
  const avatarAccept = avatarMethod?.match(/Accept:\s*['"]([^'"]+)['"]/)?.[1]
  const defaultAccept = requestSource.match(/headers:\s*\{\s*Accept:\s*['"]([^'"]+)['"]/)?.[1]

  assert.ok(avatarMethod, 'Must define getAvatarBlob')
  assert.match(avatarMethod, /responseType:\s*'blob'/, 'Avatar response must remain a Blob')
  assert.ok(defaultAccept, 'Shared request client must define its default Accept header')
  assert.ok(avatarAccept?.includes('image/png'), 'Avatar request must accept PNG success responses')
  assert.ok(avatarAccept?.includes('application/problem+json'), 'Avatar request must accept Problem Details errors')

  const client = axios.create({ headers: { Accept: defaultAccept } })
  let effectiveAccept = ''
  client.defaults.adapter = async (config) => {
    effectiveAccept = config.headers.get('Accept')
    return { data: new Blob(['png']), status: 200, statusText: 'OK', headers: {}, config }
  }
  await client.get('/api/auth/me/avatar', {
    responseType: 'blob',
    headers: { Accept: avatarAccept },
  })
  assert.equal(effectiveAccept, avatarAccept, 'Per-request Accept must override the shared JSON default')
})

test('Profile connects real AI endpoints and keeps device and reset actions in the account area', async () => {
  const profileSource = await readFile(new URL('../src/views/Profile/index.vue', import.meta.url), 'utf8')

  // AI discovery
  assert.match(profileSource, /listAiModels\(/, 'Must call listAiModels for model detection')
  assert.doesNotMatch(profileSource, /models\s*=\s*\['deepseek-chat',\s*'deepseek-reasoner'/, 'Must not use hardcoded model array')
  assert.match(profileSource, /testAiConnection\(/, 'Must call testAiConnection for connectivity test')
  assert.match(profileSource, /normalizeProvider\(/, 'Must normalize provider before calling API')
  assert.doesNotMatch(profileSource, /customEmbeddingModel|embeddingModel\s*:/, 'Profile must not ask users to configure or send an embedding model')
  assert.match(profileSource, /res\.chatModel/, 'Connection feedback must report the backend-tested chat model')
  assert.doesNotMatch(profileSource, /res\.modelCount/, 'Connection feedback must not depend on model-list discovery')
  assert.match(profileSource, /provider !== 'DEEPSEEK' && !customChatModel\.value\.trim\(\)/, 'Non-DeepSeek providers must require an explicit chat model')
  assert.match(profileSource, /provider === 'OPENAI_COMPATIBLE' && !customBaseUrl\.value\.trim\(\)/, 'Generic OpenAI-compatible providers must require an explicit Base URL')
  const saveHandler = profileSource.match(/const handleSaveAiSettings = async \(\) => \{([\s\S]*?)\n\}/)?.[1]
  assert.match(saveHandler, /getAiSettingsValidationError\(canonical\)/, 'Saving must reject invalid provider configuration')
  const connectionHandler = profileSource.match(/const handleTestConnection = async \(\) => \{([\s\S]*?)\n\}/)?.[1]
  assert.ok(connectionHandler, 'Must define the connection test handler')
  assert.match(connectionHandler, /testAiConnection\(/, 'Connection test must call the backend chat test')
  assert.doesNotMatch(connectionHandler, /listAiModels\(/, 'Connection test must work independently of model discovery')

  const accountPanel = profileSource.match(/<aside class="studio-left">([\s\S]*?)<\/aside>/)?.[1]
  assert.ok(accountPanel, 'Must render the left account panel')
  assert.match(accountPanel, /@click="handleRevokeSession\(session\)"/, 'Account panel must allow revoking other devices')
  assert.match(accountPanel, /@click="handleResetOfflineData"/, 'Account panel must expose offline reset')
  assert.match(accountPanel, /@click="handleDeleteAccount"/, 'Account panel must expose account deletion')
  assert.doesNotMatch(profileSource, /handleExportData|handleClearCache|sc_setting_(?:diagnostic_log|auto_tag|auto_summary)/)
  assert.match(profileSource, /syncStore\.resetOfflineData\(\)/, 'Offline reset handler must call syncStore.resetOfflineData()')
  assert.match(profileSource, /useAuthApi\.deleteAccount\(\{/, 'Must call deleteAccount on server')
  assert.match(profileSource, /syncStatusText/, 'Must bind dynamic sync status text')
})

const deepseekSettings = { provider: 'DEEPSEEK', baseUrl: 'https://api.deepseek.com', chatModel: 'deepseek-chat', hasApiKey: true }
const compatibleSettings = { provider: 'OPENAI_COMPATIBLE', baseUrl: 'https://gateway.example/v1', chatModel: 'custom-model', hasApiKey: true }

async function mountAiSettingsForm({
  listAiModels,
  testAiConnection,
  getAiSettings = async () => [deepseekSettings, compatibleSettings],
  beforeSaveResponse,
} = {}) {
  const [profile, client] = await Promise.all([
    readFile(new URL('../src/views/Profile/index.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/api/aiClient.ts', import.meta.url), 'utf8'),
  ])
  const normalizeProvider = client.slice(client.indexOf('export function normalizeProvider'), client.indexOf('export function getAiSettings'))
  const form = profile.slice(profile.indexOf('// === BYOK AI Settings ==='), profile.indexOf('const syncStore = useSyncStore()'))
  const { outputText } = ts.transpileModule(`
    ${normalizeProvider.replace('export ', '')}
    ${form}
    ;({ customProvider, customBaseUrl, customChatModel, customApiKey, detectingModels, detectedModels,
        testingConnection, aiSettingsLoadError,
        loadAiSettings, handleSaveAiSettings, handleTestConnection,
        handleDetectModels })
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })
  const updates = []
  const notifications = []
  const settings = runInNewContext(outputText, {
    computed, ref, watch, Error, t, profileMessages,
    getAiSettings,
    updateAiSettings: async (command) => {
      updates.push(command)
      await beforeSaveResponse?.()
      return { provider: command.provider, baseUrl: command.baseUrl, chatModel: command.chatModel, hasApiKey: true }
    },
    ElNotification: (notification) => notifications.push(notification),
    listAiModels,
    testAiConnection,
  })
  return { ...settings, updates, notifications, loading: settings.loadAiSettings() }
}

test('Profile loads the selected Provider settings and requires an explicit save before probing a draft', async () => {
  const connectionTests = []
  const modelRequests = []
  const form = await mountAiSettingsForm({
    testAiConnection: async (provider) => {
      connectionTests.push(provider)
      throw new Error('Simulated Provider rejection')
    },
    listAiModels: async (provider) => {
      modelRequests.push(provider)
      return { provider, models: ['available-model'] }
    },
  })
  await form.loading
  form.customApiKey.value = 'synthetic-deepseek-key'
  form.customProvider.value = compatibleSettings.provider
  assert.equal(form.customApiKey.value, '')
  assert.equal(form.customBaseUrl.value, compatibleSettings.baseUrl)
  assert.equal(form.customChatModel.value, compatibleSettings.chatModel)

  await form.handleTestConnection()
  assert.deepEqual(connectionTests, ['OPENAI_COMPATIBLE'])
  assert.equal(form.notifications.at(-1).message, 'Simulated Provider rejection')
  assert.equal(form.updates.length, 0)

  form.customBaseUrl.value = 'https://draft.example/v1'
  await form.handleTestConnection()
  await form.handleDetectModels()
  assert.deepEqual(connectionTests, ['OPENAI_COMPATIBLE'])
  assert.equal(modelRequests.length, 0)
  assert.equal(form.updates.length, 0)
  assert.equal(form.notifications.at(-1).title, '请先保存 AI 配置')

  form.customApiKey.value = 'synthetic-draft-endpoint-key'
  form.customProvider.value = 'DeepSeek'
  form.customProvider.value = compatibleSettings.provider
  assert.equal(form.customBaseUrl.value, compatibleSettings.baseUrl)
  assert.equal(form.customApiKey.value, '')

  form.customApiKey.value = 'synthetic-compatible-key'
  form.customProvider.value = 'SiliconFlow'
  assert.equal(form.customApiKey.value, '')
  assert.equal(form.customBaseUrl.value, '')
  assert.equal(form.customChatModel.value, '')

  form.customChatModel.value = 'siliconflow-model'
  form.customApiKey.value = 'synthetic-siliconflow-key'
  await form.handleSaveAiSettings()
  assert.equal(form.updates.length, 1)
  assert.equal(form.updates[0].provider, 'SILICONFLOW')
  assert.equal(form.updates[0].baseUrl, 'https://api.siliconflow.cn/v1')
  assert.equal(form.updates[0].apiKey, 'synthetic-siliconflow-key')
  assert.equal(form.customApiKey.value, '')

  form.customChatModel.value = 'another-model'
  await form.handleTestConnection()
  await form.handleDetectModels()
  assert.deepEqual(connectionTests, ['OPENAI_COMPATIBLE'])
  assert.deepEqual(modelRequests, ['SILICONFLOW'])
  assert.equal(form.updates.length, 1)
})

test('Profile discards late model candidates after switching Providers or changing the endpoint', async () => {
  const requests = []
  const form = await mountAiSettingsForm({
    listAiModels: (provider) => new Promise((resolve) => {
      requests.push({ provider, respond: (model) => resolve({ provider, models: [model] }) })
    }),
  })
  await form.loading
  const previous = form.handleDetectModels()
  assert.equal(requests[0].provider, 'DEEPSEEK')
  form.customProvider.value = compatibleSettings.provider
  form.customChatModel.value = ''
  const current = form.handleDetectModels()
  assert.equal(requests[1].provider, 'OPENAI_COMPATIBLE')

  requests[0].respond('previous-provider-model')
  await previous
  assert.equal(form.detectingModels.value, true)
  assert.equal(form.detectedModels.value.length, 0)
  assert.equal(form.customChatModel.value, '')

  requests[1].respond('current-provider-model')
  await current
  assert.deepEqual([...form.detectedModels.value], ['current-provider-model'])
  assert.equal(form.customChatModel.value, 'current-provider-model')

  const previousEndpoint = form.handleDetectModels()
  form.customBaseUrl.value = 'https://other-gateway.example/v1'
  assert.equal(form.detectedModels.value.length, 0)
  form.customBaseUrl.value = compatibleSettings.baseUrl
  requests[2].respond('expired-endpoint-model')
  await previousEndpoint
  assert.equal(form.detectedModels.value.length, 0)
  assert.equal(form.customChatModel.value, 'current-provider-model')
  assert.equal(form.updates.length, 0)
})

test('Profile preserves a draft entered during the initial AI settings read', async () => {
  const initialSettings = Promise.withResolvers()
  const form = await mountAiSettingsForm({ getAiSettings: () => initialSettings.promise })
  form.customBaseUrl.value = 'https://api.deepseek.com/v1'
  form.customChatModel.value = 'deepseek-reasoner'
  form.customApiKey.value = 'synthetic-initial-draft-key'
  await form.handleSaveAiSettings()
  assert.equal(form.updates.length, 0)

  initialSettings.resolve([])
  await form.loading
  assert.equal(form.customBaseUrl.value, 'https://api.deepseek.com/v1')
  assert.equal(form.customChatModel.value, 'deepseek-reasoner')
  assert.equal(form.customApiKey.value, 'synthetic-initial-draft-key')
  await form.handleSaveAiSettings()
  assert.equal(form.updates.length, 1)
  assert.equal(form.updates[0].apiKey, 'synthetic-initial-draft-key')
})

test('Profile clears the saved Key and preserves a different Key entered during saving', async () => {
  const saveResponses = []
  const form = await mountAiSettingsForm({
    beforeSaveResponse: () => new Promise((resolve) => saveResponses.push(resolve)),
  })
  await form.loading
  form.customApiKey.value = 'synthetic-submitted-key'
  const firstSave = form.handleSaveAiSettings()
  form.customBaseUrl.value = 'https://api.deepseek.com/v1'
  form.customBaseUrl.value = deepseekSettings.baseUrl
  saveResponses[0]()
  await firstSave
  assert.equal(form.customApiKey.value, '')

  form.customApiKey.value = 'synthetic-next-submitted-key'
  const secondSave = form.handleSaveAiSettings()
  form.customApiKey.value = 'synthetic-new-key'
  saveResponses[1]()
  await secondSave
  assert.equal(form.customApiKey.value, 'synthetic-new-key')
})

test('LocalRepository and useSyncStore provide persistent offline reset pipeline', async () => {
  const [repoSource, storeSource] = await Promise.all([
    readFile(new URL('../src/services/localRepository.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/store/useSyncStore.ts', import.meta.url), 'utf8'),
  ])

  assert.match(repoSource, /async\s+resetOfflineStorage\(\)/, 'LocalRepository must define resetOfflineStorage')
  assert.match(repoSource, /DELETE\s+FROM\s+local_mutations/, 'Must purge local_mutations table')
  assert.match(repoSource, /clearAllStructuredResources\(database,\s*this\.userId\)/, 'Must purge structured resource tables')
  assert.match(repoSource, /reset_required\s*=\s*1/, 'Must set reset_required = 1 in sync_metadata')
  assert.match(repoSource, /cursor\s*=\s*NULL/, 'Must reset cursor to NULL in sync_metadata')
  assert.match(repoSource, /focus_sync_seq\s*=\s*NULL/, 'Must reset focus_sync_seq to NULL in sync_metadata')
  assert.match(repoSource, /review_sync_seq\s*=\s*NULL/, 'Must reset review_sync_seq to NULL in sync_metadata')

  assert.match(storeSource, /(async\s+function\s+resetOfflineData|resetOfflineData\s*[:=]\s*async)/, 'useSyncStore must expose resetOfflineData action')
  assert.match(storeSource, /resetOfflineStorage\(\)/, 'useSyncStore.resetOfflineData must call repository.resetOfflineStorage()')
})

test('password confirmation 401 does not trigger global auth recovery', async () => {
  const [requestSource, sessionSource] = await Promise.all([
    readFile(new URL('../src/api/request.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/auth/authSessionState.ts', import.meta.url), 'utf8'),
  ])
  const authSessionPolicy = await import('../src/auth/authSessionState.ts')
  const isConfirmationFailure = authSessionPolicy.isPasswordConfirmationFailure

  const wrongPasswordProblem = { code: 'UNAUTHENTICATED', detail: 'Invalid credentials' }
  const expiredTokenProblem = { code: 'UNAUTHENTICATED', detail: 'Authentication is required' }
  assert.equal(isConfirmationFailure('/api/auth/me', 'DELETE', wrongPasswordProblem), true, 'Must recognize wrong deletion-confirmation credentials')
  assert.equal(isConfirmationFailure('https://api.example/api/auth/me?retry=1', 'delete', wrongPasswordProblem), true, 'Must normalize absolute URLs, query strings, and method case')
  assert.equal(isConfirmationFailure('/api/auth/me', 'DELETE', expiredTokenProblem), false, 'Must allow normal recovery for an expired bearer token')
  assert.equal(isConfirmationFailure('/api/auth/me', 'PUT', wrongPasswordProblem), false, 'Must preserve normal recovery for other /me operations')
  assert.equal(isConfirmationFailure('/api/auth/sessions', 'DELETE', wrongPasswordProblem), false, 'Must preserve normal recovery for other DELETE operations')
  assert.match(sessionSource, /isPasswordConfirmationFailure\s*\(/, 'Must centralize the route and Problem Details policy')
  assert.match(requestSource, /isPasswordConfirmationFailure\(originalRequest\.url\s*\?\?\s*['"]['"],\s*originalRequest\.method,\s*error\.response\?\.data\)/, 'Must use the policy with the Axios 401 response')
  assert.match(requestSource, /if \(error\.response\?\.status\s*===\s*401\s*&&\s*originalRequest\s*&&\s*session\s*&&\s*!isConfirmationFailure/, 'Must gate the shared 401 recovery path with the policy')
})

test('avatar offline caching integrates IndexedDB with auth store and Profile', async () => {
  const [profileSource, storeSource, cacheSource, headerSource] = await Promise.all([
    readFile(new URL('../src/views/Profile/index.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/store/useAuthStore.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/services/avatarCache.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/layout/AppHeader.vue', import.meta.url), 'utf8'),
  ])

  // Profile delegates to store and does not overwrite avatarUrl on failure
  assert.match(profileSource, /computed\(\(\)\s*=>\s*authStore\.avatarUrl\)/, 'Profile must compute userAvatarUrl directly from authStore')
  assert.match(profileSource, /await\s+authStore\.loadAvatar\(\)/, 'Profile must delegate loadAvatar to authStore.loadAvatar()')
  assert.doesNotMatch(profileSource, /catch\s*\{[\s\S]*?authStore\.setAvatarUrl\(['"]['"]\)/, 'Profile must not wipe authStore avatarUrl on network failure')

  // Auth store loads local cache first and syncs in background
  assert.match(storeSource, /import\s*\{[^}]*getAvatarCache[^}]*\}\s*from\s*['"]@\/services\/avatarCache['"]/, 'Store must import avatarCache service')
  assert.match(storeSource, /await\s+getAvatarCache\(requestedUserId\)/, 'Store must read avatar from IndexedDB cache')
  assert.match(storeSource, /await\s+saveAvatarCache\(requestedUserId,\s*blob\)/, 'Store must save fetched blob to IndexedDB cache')
  assert.match(storeSource, /await\s+deleteAvatarCache\(requestedUserId\)/, 'Store must delete cache on 404 response')
  assert.match(storeSource, /afterHydrate[\s\S]*?loadAvatar/, 'Hydration must trigger avatar loading')

  // Header refreshes avatar when authenticated
  assert.match(headerSource, /if\s*\(authStore\.isAuthenticated\)\s*\{\s*void\s+authStore\.loadAvatar\(\)/, 'AppHeader must trigger loadAvatar when authenticated')

  // avatarCache guards
  assert.match(cacheSource, /blob\.size\s*>\s*0/, 'Cache must verify non-empty blob')
})

test('hasAvatar contract skips avatar fetch when false, queries when true, and synchronizes state', async () => {
  const [storeSource, profileSource, schemaSource] = await Promise.all([
    readFile(new URL('../src/store/useAuthStore.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/views/Profile/index.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/api/generated/schema.ts', import.meta.url), 'utf8'),
  ])

  // Schema verification: hasAvatar is required boolean in UserView
  const userViewSchema = schemaSource.slice(schemaSource.indexOf('UserView: {'), schemaSource.indexOf('AiSettingsCommand: {'))
  assert.match(userViewSchema, /hasAvatar:\s*boolean;/, 'UserView schema must define required boolean hasAvatar')

  // Auth store loadAvatar behavior: skips getAvatarBlob when hasAvatar is false
  assert.match(
    storeSource,
    /user\.value\s*&&\s*user\.value\.hasAvatar\s*===\s*false[\s\S]*?invalidateAvatarRequest\(\)[\s\S]*?clearAvatarDisplay\(\)[\s\S]*?await\s+deleteAvatarCache\(requestedUserId\)[\s\S]*?return\s*['"]['"]/,
    'loadAvatar must skip getAvatarBlob, clear display and delete cache when hasAvatar === false',
  )

  // Auth store loadAvatar behavior: only GETs avatar when hasAvatar === true
  assert.match(
    storeSource,
    /user\.value\?\.hasAvatar\s*===\s*true[\s\S]*?useAuthApi\.getAvatarBlob\(\)/,
    'loadAvatar must only call getAvatarBlob when hasAvatar === true',
  )

  // Auth store 404 error handling sets hasAvatar to false and clears display/cache
  assert.match(
    storeSource,
    /status\s*===\s*404[\s\S]*?hasAvatar\s*=\s*false[\s\S]*?clearAvatarDisplay\(\)[\s\S]*?await\s+deleteAvatarCache\(requestedUserId\)/,
    '404 on getAvatarBlob must set hasAvatar = false and clear avatar display and cache',
  )

  // setAvatarFromBlob and clearAvatar maintain hasAvatar
  assert.match(
    storeSource,
    /async\s+function\s+setAvatarFromBlob[\s\S]*?user\.value\.hasAvatar\s*=\s*true/,
    'setAvatarFromBlob must set hasAvatar = true for the matched user',
  )
  assert.match(
    storeSource,
    /async\s+function\s+clearAvatar[\s\S]*?user\.value\.hasAvatar\s*=\s*false/,
    'clearAvatar must set hasAvatar = false for the matched user',
  )

  // fetchMe handles hasAvatar transitions
  assert.match(
    storeSource,
    /me\.hasAvatar\s*===\s*false[\s\S]*?clearAvatarDisplay\(\)[\s\S]*?deleteAvatarCache\(me\.id\)[\s\S]*?me\.hasAvatar\s*===\s*true[\s\S]*?loadAvatar\(\)/,
    'fetchMe must clear avatar when me.hasAvatar is false and trigger loadAvatar when true',
  )

  // Profile delegates upload/reset to useAuthStore and useAuthStore syncs hasAvatar via API
  assert.match(
    profileSource,
    /authStore\.uploadAvatar\(file\)/,
    'Profile must call authStore.uploadAvatar(file)',
  )
  assert.match(
    profileSource,
    /authStore\.resetAvatar\(\)/,
    'Profile must call authStore.resetAvatar()',
  )
  assert.match(
    storeSource,
    /async\s+function\s+uploadAvatar[\s\S]*?useAuthApi\.uploadAvatar\(file\)[\s\S]*?user\.value\.hasAvatar\s*=\s*true/,
    'useAuthStore.uploadAvatar must call useAuthApi.uploadAvatar and set user.value.hasAvatar = true',
  )
  assert.match(
    storeSource,
    /async\s+function\s+resetAvatar[\s\S]*?useAuthApi\.resetAvatar\(\)[\s\S]*?user\.value\.hasAvatar\s*=\s*false/,
    'useAuthStore.resetAvatar must call useAuthApi.resetAvatar and set user.value.hasAvatar = false',
  )
})

test('ChangePasswordDialog clears server error on input, toggles password visibility, and prevents duplicate submit', async () => {
  const source = await readFile(new URL('../src/components/profile/ChangePasswordDialog.vue', import.meta.url), 'utf8')
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
  const ast = ts.createSourceFile('ChangePasswordDialog.ts', script, ts.ScriptTarget.Latest, true)
  const stripped = ast.statements
    .filter(s => !ts.isImportDeclaration(s) && !ts.isTypeAliasDeclaration(s) && !ts.isInterfaceDeclaration(s))
    .map(s => s.getText(ast))
    .join('\n')
  const propsDeclaration = stripped.match(/const props = withDefaults\([\s\S]*?\n\)/)[0]
  const emitsDeclaration = stripped.match(/const emit = defineEmits<[\s\S]*?>\(\)/)[0]
  const normalizedScript = stripped
    .replace(propsDeclaration, 'const props = mockProps')
    .replace(emitsDeclaration, 'const emit = (event, payload) => emitted.push({ event, payload })')

  const emitted = []
  const mockProps = reactive({ modelValue: true, submitting: false, errorMessage: '原密码不正确' })
  const { outputText } = ts.transpileModule(`
    ${normalizedScript}
    ;({ form, showOldPassword, showNewPassword, showConfirmPassword, displayError, clearError, handleClose, handleSubmit })
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })

  const ctrl = runInNewContext(outputText, {
    reactive, ref, computed, watch, t, validateNewPassword, mockProps, emitted,
  })

  assert.equal(ctrl.displayError.value, '原密码不正确')
  ctrl.form.oldPassword = 'OldPass!123'
  ctrl.clearError()
  assert.ok(emitted.some(e => e.event === 'clear-error'))
  mockProps.errorMessage = ''
  assert.equal(ctrl.displayError.value, '')

  ctrl.form.newPassword = 'NewPass!456'
  ctrl.form.confirmPassword = 'NewPass!456'
  ctrl.handleSubmit()
  assert.equal(emitted.filter(e => e.event === 'submit').length, 1)

  mockProps.submitting = true
  ctrl.handleSubmit()
  ctrl.handleClose()
  assert.equal(emitted.filter(e => e.event === 'submit').length, 1, 'Enter while submitting must not double-submit')
  assert.equal(emitted.filter(e => e.event === 'cancel').length, 0, 'Close while submitting must be ignored')
  assert.match(source, /role="alert"/)
  assert.match(source, /autocomplete="current-password"/)
  assert.match(source, /autocomplete="new-password"/)
})

test('Profile BYOK form surfaces settings load errors, warns info on empty model lists, and resets testingConnection on switch', async () => {
  const failedForm = await mountAiSettingsForm({
    getAiSettings: async () => { throw new Error('network down') },
  })
  await failedForm.loading
  assert.equal(failedForm.aiSettingsLoadError.value, t(profileMessages.aiSettingsLoadFailed))

  let resolveConnection
  const form = await mountAiSettingsForm({
    listAiModels: async (provider) => ({ provider, models: [] }),
    testAiConnection: () => new Promise((resolve) => { resolveConnection = resolve }),
  })
  await form.loading
  await form.handleDetectModels()
  assert.equal(form.notifications.at(-1).type, 'info')
  assert.equal(form.notifications.at(-1).title, t(profileMessages.detectionEmpty))

  const probePromise = form.handleTestConnection()
  assert.equal(form.testingConnection.value, true)
  form.customProvider.value = compatibleSettings.provider
  assert.equal(form.testingConnection.value, false, 'switching provider must reset testingConnection synchronously')
  resolveConnection({ provider: 'DEEPSEEK', reachable: true, chatModel: 'deepseek-chat' })
  await probePromise
  assert.equal(form.testingConnection.value, false)
})

test('Profile isolates dashboard stats failure from local subjects, prioritizes offline sync status, and revokes sessions by id', async () => {
  const profileSource = await readFile(new URL('../src/views/Profile/index.vue', import.meta.url), 'utf8')
  const extractErrorSlice = profileSource.slice(
    profileSource.indexOf('function extractErrorDetail('),
    profileSource.indexOf('const settingsStore = useSettingsStore()'),
  )
  const sessionsSlice = profileSource.slice(
    profileSource.indexOf('const formatSessionDate ='),
    profileSource.indexOf('// === BYOK AI Settings ==='),
  )
  const statsSyncSlice = profileSource.slice(
    profileSource.indexOf('const syncStore = useSyncStore()'),
    profileSource.indexOf('// === Settings ==='),
  )

  const sessions = ref([
    { id: 'sess-cur', serverDeviceId: 'dev-1', deviceName: 'Current PC', current: true },
    { id: 'sess-old-a', serverDeviceId: 'dev-shared', deviceName: 'Laptop A', current: false },
    { id: 'sess-old-b', serverDeviceId: 'dev-shared', deviceName: 'Laptop B', current: false },
  ])
  const sessionsLoading = ref(false)
  const sessionsError = ref(null)
  const revokingSessionId = ref(null)
  const continuousStudyDays = ref(0)
  const statsError = ref(null)
  const coreStats = ref([
    { id: 'blocks', value: '0' },
    { id: 'tasks', value: '0' },
    { id: 'focus', value: '0h' },
    { id: 'pomodoros', value: '0' },
    { id: 'weekly_new', value: '0' },
  ])
  const subjects = ref([])
  const revokedIds = []
  const notifications = []
  const syncStoreMock = {
    isSyncing: false,
    lastSyncError: 'TIMEOUT',
    reviewSyncError: null,
    resetRequired: false,
  }
  const authStoreMock = { loginGeneration: 1, serverDeviceId: 'dev-1' }

  const { outputText } = ts.transpileModule(`
    ${extractErrorSlice}
    ${sessionsSlice}
    ${statsSyncSlice}
    ;({ isNetworkOnline, syncStatusLevel, syncStatusText, loadStats, handleRevokeSession })
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })

  const ctrl = runInNewContext(outputText, {
    ref,
    computed,
    t,
    profileMessages,
    Error,
    navigator: { onLine: true },
    locale: ref('zh-CN'),
    autoSyncEnabled: ref(true),
    authStore: authStoreMock,
    sessions,
    sessionsLoading,
    sessionsError,
    revokingSessionId,
    continuousStudyDays,
    statsError,
    coreStats,
    subjects,
    useAuthApi: {
      listSessions: async () => ({ items: sessions.value }),
      revokeSession: async (id) => { revokedIds.push(id) },
    },
    useSyncStore: () => syncStoreMock,
    pomodoroStore: { pendingSessions: [] },
    statsStore: {
      loadDashboard: async () => { throw new Error('stats server unreachable') },
      overview: {},
      weekly: { days: [] },
    },
    knowledgeStore: {
      loadLocalBlocks: async () => {},
      recentBlocks: [
        { id: 'kb-1', subjectId: 'sub-math', deletedAt: null },
        { id: 'kb-2', subjectId: 'sub-math', deletedAt: null },
      ],
    },
    subjectStore: {
      subjects: [{ id: 'sub-math', name: '高等数学' }],
      loadSubjects: async () => {},
    },
    ElMessageBox: { confirm: async () => 'confirm' },
    ElNotification: (note) => notifications.push(note),
  })

  assert.equal(ctrl.syncStatusLevel.value, 'error')
  ctrl.isNetworkOnline.value = false
  assert.equal(ctrl.syncStatusLevel.value, 'offline')
  assert.equal(ctrl.syncStatusText.value, t(profileMessages.offline))

  await ctrl.loadStats()
  assert.equal(statsError.value, 'stats server unreachable')
  assert.equal(subjects.value.length, 1, 'local subject distribution must still populate when stats dashboard fails')
  assert.equal(subjects.value[0].count, 2)

  await ctrl.handleRevokeSession(sessions.value[1])
  assert.deepEqual(revokedIds, ['sess-old-a'])
  assert.deepEqual(sessions.value.map(s => s.id), ['sess-cur', 'sess-old-b'], 'revocation must filter by session.id instead of serverDeviceId')
})

test('Profile language dropdown dismisses on outside click/Escape and modal actions guard loginGeneration across confirmation', async () => {
  const profileSource = await readFile(new URL('../src/views/Profile/index.vue', import.meta.url), 'utf8')
  const extractErrorSlice = profileSource.slice(
    profileSource.indexOf('function extractErrorDetail('),
    profileSource.indexOf('const settingsStore = useSettingsStore()'),
  )
  const dropdownSlice = profileSource.slice(
    profileSource.indexOf('const showLangMenu = ref('),
    profileSource.indexOf('function selectLocale('),
  )
  const resetDeleteSlice = profileSource.slice(
    profileSource.indexOf('const isResettingOffline = ref('),
    profileSource.indexOf('// === AI Usage Guard B Logic ==='),
  )
  const pointerSlice = profileSource.slice(
    profileSource.indexOf('const handleWindowPointerDown ='),
    profileSource.indexOf('onMounted(async () => {'),
  )

  const notifications = []
  const deleteCalls = []
  const clearSessionCalls = []
  const resetOfflineCalls = []
  const insideLangNode = { id: 'lang-menu-option' }
  const outsideLangNode = { id: 'settings-backdrop' }
  const authStoreMock = { loginGeneration: 1, isAuthenticated: true, clearSession: () => clearSessionCalls.push(true) }

  const { outputText } = ts.transpileModule(`
    const localeOptions = [{ value: 'zh-CN', label: '简体中文' }]
    const locale = ref('zh-CN')
    const isNetworkOnline = ref(true)
    ${extractErrorSlice}
    ${dropdownSlice}
    ${resetDeleteSlice}
    ${pointerSlice}
    ;({ showLangMenu, langDropdownRef, setLangDropdownRef, handleWindowPointerDown, handleWindowKeydown, handleResetOfflineData, handleDeleteAccount })
  `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })

  const ctrl = runInNewContext(outputText, {
    ref,
    computed,
    t,
    profileMessages,
    Error,
    navigator: { onLine: true },
    authStore: authStoreMock,
    syncStore: { resetOfflineData: async () => { resetOfflineCalls.push(true) } },
    useAuthApi: {
      deleteAccount: async (payload) => {
        deleteCalls.push(payload)
        return { id: 'del-req-1' }
      },
    },
    router: {
      push: async () => { throw new Error('Navigation cancelled') },
    },
    loadStats: async () => {},
    ElMessageBox: {
      confirm: async () => {
        authStoreMock.loginGeneration = 2
        return 'confirm'
      },
      prompt: async () => ({ value: 'Secret!123' }),
    },
    ElNotification: (note) => notifications.push(note),
    window: { location: { pathname: '/profile', assign() {} } },
  })

  // Function ref cleanly accepts DOM-like element and ignores null/array non-element inputs
  ctrl.setLangDropdownRef({ contains: node => node === insideLangNode })
  ctrl.showLangMenu.value = true
  ctrl.handleWindowPointerDown({ target: insideLangNode })
  assert.equal(ctrl.showLangMenu.value, true)
  ctrl.handleWindowPointerDown({ target: outsideLangNode })
  assert.equal(ctrl.showLangMenu.value, false)

  ctrl.showLangMenu.value = true
  ctrl.handleWindowKeydown({ key: 'Escape' })
  assert.equal(ctrl.showLangMenu.value, false)

  // Stale loginGeneration during ElMessageBox.confirm cancels resetOfflineData
  await ctrl.handleResetOfflineData()
  assert.equal(resetOfflineCalls.length, 0)

  // Post-delete navigation rejection does not report accountCloseFailed when deleteAccount already succeeded
  await ctrl.handleDeleteAccount()
  assert.equal(deleteCalls.length, 1)
  assert.equal(clearSessionCalls.length, 1)
  assert.equal(notifications.at(-1).title, t(profileMessages.accountCloseAccepted))
})

test('Profile merges pending Pomodoro focus seconds, completed count, and current-week active days across online load and offline fallback', async () => {
  const profileSource = await readFile(new URL('../src/views/Profile/index.vue', import.meta.url), 'utf8')
  const extractErrorSlice = profileSource.slice(
    profileSource.indexOf('function extractErrorDetail('),
    profileSource.indexOf('const settingsStore = useSettingsStore()'),
  )
  const sessionsSlice = profileSource.slice(
    profileSource.indexOf('const formatSessionDate ='),
    profileSource.indexOf('// === BYOK AI Settings ==='),
  )
  const statsSyncSlice = profileSource.slice(
    profileSource.indexOf('const syncStore = useSyncStore()'),
    profileSource.indexOf('// === Settings ==='),
  )

  const formatLocalDate = (date) => {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }

  const now = new Date()
  const weekday = now.getDay() || 7
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - weekday + 1)
  const weekDays = Array.from({ length: 7 }, (_, offset) => {
    const day = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + offset)
    return formatLocalDate(day)
  })
  const twoWeeksAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 14)

  const createProfileCtrl = ({ shouldRejectStats = false, weeklyDays = [], overview = {}, pomodoroState }) => {
    const sessions = ref([])
    const sessionsLoading = ref(false)
    const sessionsError = ref(null)
    const revokingSessionId = ref(null)
    const continuousStudyDays = ref(0)
    const statsError = ref(null)
    const coreStats = ref([
      { id: 'blocks', value: '0' },
      { id: 'tasks', value: '0' },
      { id: 'focus', value: '0h' },
      { id: 'pomodoros', value: '0' },
      { id: 'weekly_new', value: '0' },
    ])
    const subjects = ref([])

    const { outputText } = ts.transpileModule(`
      ${extractErrorSlice}
      ${sessionsSlice}
      ${statsSyncSlice}
      ;({ loadStats, continuousStudyDays, coreStats, statsError })
    `, { compilerOptions: { target: ts.ScriptTarget.ES2022 } })

    return runInNewContext(outputText, {
      ref,
      computed,
      t,
      profileMessages,
      Error,
      navigator: { onLine: true },
      locale: ref('zh-CN'),
      autoSyncEnabled: ref(true),
      authStore: { loginGeneration: 1, serverDeviceId: 'dev-1' },
      sessions,
      sessionsLoading,
      sessionsError,
      revokingSessionId,
      continuousStudyDays,
      statsError,
      coreStats,
      subjects,
      useAuthApi: {
        listSessions: async () => ({ items: [] }),
        revokeSession: async () => {},
      },
      useSyncStore: () => ({ isSyncing: false, lastSyncError: null, reviewSyncError: null, resetRequired: false }),
      pomodoroStore: pomodoroState,
      statsStore: {
        loadDashboard: async () => {
          if (shouldRejectStats) throw new Error('offline')
        },
        overview,
        weekly: { days: weeklyDays },
      },
      knowledgeStore: { loadLocalBlocks: async () => {}, recentBlocks: [] },
      subjectStore: { subjects: [], loadSubjects: async () => {} },
      ElMessageBox: { confirm: async () => 'confirm' },
      ElNotification: () => {},
    })
  }

  // 1. Online load: merges pending seconds/completed count, dedupes same-day focus, adds uncovered week day, ignores out-of-week/zero-second pending sessions
  const onlineCtrl = createProfileCtrl({
    shouldRejectStats: false,
    overview: { activeKnowledgeBlocks: 12, activeTasks: 3, focusSeconds: 3600, focusCompletedCount: 2 },
    weeklyDays: weekDays.map((date, idx) => ({
      date,
      focusSeconds: idx === 0 ? 1200 : 0,
      createdKnowledgeCount: idx === 0 ? 4 : 0,
    })),
    pomodoroState: {
      isReady: true,
      pendingFocusSeconds: 3600,
      pendingCompletedCount: 2,
      pendingSessions: [
        { durationSeconds: 300, endedAt: `${weekDays[0]}T12:00:00` },
        { durationSeconds: 1500, endedAt: `${weekDays[1]}T14:00:00` },
        { durationSeconds: 0, endedAt: `${weekDays[2]}T15:00:00` },
        { durationSeconds: 1800, endedAt: `${formatLocalDate(twoWeeksAgo)}T10:00:00` },
      ],
    },
  })

  await onlineCtrl.loadStats()
  assert.equal(onlineCtrl.continuousStudyDays.value, 2)
  assert.equal(onlineCtrl.coreStats.value[0].value, '12')
  assert.equal(onlineCtrl.coreStats.value[1].value, '3')
  assert.equal(onlineCtrl.coreStats.value[2].value, '2.0h')
  assert.equal(onlineCtrl.coreStats.value[3].value, '4')
  assert.equal(onlineCtrl.coreStats.value[4].value, '4')

  // 2. Offline fallback: still surfaces ready pending sessions for current local week and ignores prior-week pending sessions
  const todayKey = formatLocalDate(now)
  const offlineCtrl = createProfileCtrl({
    shouldRejectStats: true,
    pomodoroState: {
      isReady: true,
      pendingFocusSeconds: 1800,
      pendingCompletedCount: 1,
      pendingSessions: [
        { durationSeconds: 1200, endedAt: `${todayKey}T09:00:00` },
        { durationSeconds: 600, endedAt: `${formatLocalDate(twoWeeksAgo)}T09:00:00` },
      ],
    },
  })

  await offlineCtrl.loadStats()
  assert.equal(offlineCtrl.statsError.value, 'offline')
  assert.equal(offlineCtrl.continuousStudyDays.value, 1)
  assert.equal(offlineCtrl.coreStats.value[2].value, '0.5h')
  assert.equal(offlineCtrl.coreStats.value[3].value, '1')
})
