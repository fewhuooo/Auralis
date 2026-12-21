import { defineStore, getActivePinia, type PiniaPluginContext } from 'pinia'
import { ref, computed, onScopeDispose, watch } from 'vue'
import {
  useAuthApi,
  type AccountDeletionRequest,
  type AccountDeletionResponse,
  type AuthResult,
  type EmailCodeRequest,
  type LoginRequest,
  type PasswordChangeRequest,
  type PasswordResetRequest,
  type RegisterRequest,
  type SessionListResponse,
  type TokenPair,
  type UserView,
} from '@/api/useAuthApi'
import { getDeviceIdentity } from '@/auth/deviceIdentity'
import { isValidSession } from '@/auth/sessionValidation'
import {
  clearReauthenticationNotice,
  markReauthenticationNotice,
  type AuthSessionStatus,
} from '@/auth/authSessionState'
import { deleteAvatarCache, getAvatarCache, saveAvatarCache } from '@/services/avatarCache'
import {
  activatePcSessionRuntime,
  deactivatePcSessionRuntimeForIdentity,
  deactivatePcSessionRuntimeForPinia,
} from '@/services/sessionRuntime'

export { isValidSession }

export interface LoginPayload {
  username: string
  password: string
  clientDeviceKey?: string
  deviceName?: string
  platform?: 'WEB' | 'WINDOWS' | 'MACOS' | 'IOS' | 'ANDROID' | 'HARMONY' | 'UNKNOWN'
}

export interface RegisterPayload {
  username: string
  email: string
  emailCode: string
  password: string
  clientDeviceKey?: string
  deviceName?: string
  platform?: 'WEB' | 'WINDOWS' | 'MACOS' | 'IOS' | 'ANDROID' | 'HARMONY' | 'UNKNOWN'
}

export const useAuthStore = defineStore(
  'auth',
  () => {
    const user = ref<UserView | null>(null)
    const credentials = ref<{ tokens: TokenPair | null; sessionId: string | null }>({ tokens: null, sessionId: null })
    const tokens = computed({
      get: () => credentials.value.tokens,
      set: (tokens: TokenPair | null) => { credentials.value = { ...credentials.value, tokens } },
    })
    const serverSessionId = computed(() => credentials.value.sessionId)
    // Local request tickets keep the same session ID throughout a login.
    const sessionId = ref<string | null>(null)
    const serverDeviceId = ref<string | null>(null)
    const isHydrated = ref<boolean>(true)
    const authStatus = ref<AuthSessionStatus>('anonymous')
    const loginGeneration = ref(Symbol('auth-session'))
    const avatarUrl = ref<string>('')
    let currentAvatarBlobUrl: string | null = null
    let currentAvatarUserId: string | null = null
    let avatarRequestGeneration = 0
    let currentLoadUser: string | null = null
    let loadAvatarPromise: Promise<string> | null = null

    function invalidateAvatarRequest(): void {
      avatarRequestGeneration += 1
      currentLoadUser = null
      loadAvatarPromise = null
    }

    function clearAvatarDisplay(): void {
      if (currentAvatarBlobUrl) {
        URL.revokeObjectURL(currentAvatarBlobUrl)
        currentAvatarBlobUrl = null
      }
      currentAvatarUserId = null
      avatarUrl.value = ''
    }

    function showAvatarBlob(userId: string, blob: Blob): string {
      if (currentAvatarBlobUrl) URL.revokeObjectURL(currentAvatarBlobUrl)
      currentAvatarBlobUrl = URL.createObjectURL(blob)
      currentAvatarUserId = userId
      avatarUrl.value = currentAvatarBlobUrl
      return currentAvatarBlobUrl
    }

    const token = computed({
      get: () => tokens.value?.accessToken ?? null,
      set: (val: string | null) => {
        if (tokens.value) {
          tokens.value.accessToken = val ?? undefined
        } else if (val) {
          tokens.value = { accessToken: val }
        }
      },
    })

    const refreshToken = computed({
      get: () => tokens.value?.refreshToken ?? null,
      set: (val: string | null) => {
        if (tokens.value) {
          tokens.value.refreshToken = val ?? undefined
        } else if (val) {
          tokens.value = { refreshToken: val }
        }
      },
    })

    const username = computed(() => user.value?.username || null)
    const isAuthenticated = computed(() => Boolean(
      authStatus.value === 'authenticated'
      && tokens.value?.accessToken
      && tokens.value?.refreshToken
      && user.value?.id
      && serverDeviceId.value,
    ))
    const requiresReauthentication = computed(() => authStatus.value === 'reauthentication-required')

    const owningPinia = getActivePinia()
    let isDisposed = false

    watch(
      [() => user.value?.id, serverDeviceId, sessionId, authStatus, () => Boolean(tokens.value?.accessToken)],
      () => { loginGeneration.value = Symbol('auth-session') },
      { flush: 'sync' },
    )

    watch(
      () => (
        isAuthenticated.value && user.value?.id && serverDeviceId.value && sessionId.value
          ? { userId: user.value.id, serverDeviceId: serverDeviceId.value, sessionId: sessionId.value }
          : null
      ),
      (next, prev) => {
        if (
          next
          && prev
          && next.userId === prev.userId
          && next.serverDeviceId === prev.serverDeviceId
          && next.sessionId === prev.sessionId
        ) {
          return
        }
        if (next) {
          activatePcSessionRuntime(
            next,
            () => !isDisposed
              && (!owningPinia || getActivePinia() === owningPinia)
              && isAuthenticated.value
              && user.value?.id === next.userId
              && serverDeviceId.value === next.serverDeviceId
              && sessionId.value === next.sessionId,
            owningPinia ?? null,
          )
          return
        }
        if (prev) {
          void deactivatePcSessionRuntimeForIdentity(prev, 'auth-change', owningPinia ?? null).catch(() => undefined)
        }
      },
      { flush: 'sync', immediate: true },
    )

    onScopeDispose(() => {
      isDisposed = true
      void deactivatePcSessionRuntimeForPinia(owningPinia ?? null, 'unmount').catch(() => undefined)
    })

    function setSession(result: AuthResult | null | undefined): void {
      if (!result || !result.user || !result.tokens || !result.sessionId || !result.serverDeviceId) {
        clearSession()
        return
      }
      loginGeneration.value = Symbol('auth-session')
      invalidateAvatarRequest()
      if (currentAvatarUserId && currentAvatarUserId !== result.user.id) {
        clearAvatarDisplay()
      }
      authStatus.value = 'anonymous'
      user.value = result.user ?? null
      applyRefresh(result.tokens, result.sessionId)
      sessionId.value = result.sessionId
      serverDeviceId.value = result.serverDeviceId ?? null
      authStatus.value = 'authenticated'
      clearReauthenticationNotice()
      void loadAvatar()
    }

    function applyRefresh(nextTokens: TokenPair, nextSessionId: string, refreshedUser?: UserView): void {
      credentials.value = { tokens: nextTokens, sessionId: nextSessionId }
      if (!refreshedUser || (user.value && user.value.id !== refreshedUser.id)) return
      const previousHasAvatar = user.value?.hasAvatar
      user.value = refreshedUser
      if (refreshedUser.hasAvatar === false) {
        invalidateAvatarRequest()
        clearAvatarDisplay()
        if (refreshedUser.id) void deleteAvatarCache(refreshedUser.id)
        return
      }
      if (refreshedUser.hasAvatar === true && (previousHasAvatar !== true || !avatarUrl.value)) {
        void loadAvatar()
      }
    }

    function clearSession(): void {
      const currentUserId = user.value?.id
      invalidateAvatarRequest()
      user.value = null
      credentials.value = { tokens: null, sessionId: null }
      sessionId.value = null
      serverDeviceId.value = null
      authStatus.value = 'anonymous'
      clearReauthenticationNotice()
      clearAvatarDisplay()
      if (currentUserId) void deleteAvatarCache(currentUserId)
    }

    function requireReauthentication(): void {
      invalidateAvatarRequest()
      user.value = null
      credentials.value = { tokens: null, sessionId: null }
      sessionId.value = null
      serverDeviceId.value = null
      authStatus.value = 'reauthentication-required'
      markReauthenticationNotice()
      clearAvatarDisplay()
    }

    async function login(payload: LoginPayload): Promise<AuthResult> {
      const identity = getDeviceIdentity()
      const req: LoginRequest = {
        username: payload.username.trim(),
        password: payload.password,
        clientDeviceKey: payload.clientDeviceKey || identity.clientDeviceKey,
        deviceName: payload.deviceName?.trim() || identity.deviceName,
        platform: payload.platform || identity.platform,
      }
      const result = await useAuthApi.login(req)
      setSession(result)
      return result
    }

    async function register(payload: RegisterPayload): Promise<AuthResult> {
      const identity = getDeviceIdentity()
      const req: RegisterRequest = {
        username: payload.username.trim(),
        email: payload.email.trim(),
        emailCode: payload.emailCode.trim(),
        password: payload.password,
        clientDeviceKey: payload.clientDeviceKey || identity.clientDeviceKey,
        deviceName: payload.deviceName?.trim() || identity.deviceName,
        platform: payload.platform || identity.platform,
      }
      const result = await useAuthApi.register(req)
      setSession(result)
      return result
    }

    async function logout(): Promise<void> {
      const generation = loginGeneration.value
      try {
        if (tokens.value?.accessToken) {
          await useAuthApi.logout()
        }
      } catch (error) {
        throw error // Re-throw so the UI can provide feedback
      } finally {
        if (loginGeneration.value === generation) clearSession()
      }
    }

    async function fetchMe(): Promise<UserView> {
      const generation = loginGeneration.value
      const me = await useAuthApi.getMe()
      if (loginGeneration.value !== generation) return me
      if (me) {
        user.value = me
        if (me.hasAvatar === false) {
          invalidateAvatarRequest()
          clearAvatarDisplay()
          if (me.id) void deleteAvatarCache(me.id)
        } else if (me.hasAvatar === true) {
          void loadAvatar()
        }
      }
      return me
    }

    function setAvatarUrl(url: string): void {
      invalidateAvatarRequest()
      if (currentAvatarBlobUrl && currentAvatarBlobUrl !== url) URL.revokeObjectURL(currentAvatarBlobUrl)
      currentAvatarBlobUrl = null
      avatarUrl.value = url
      if (url.startsWith('blob:')) {
        currentAvatarBlobUrl = url
        currentAvatarUserId = user.value?.id ?? null
      } else {
        currentAvatarUserId = null
      }
    }

    async function loadAvatar(): Promise<string> {
      const requestedUserId = user.value?.id
      if (!tokens.value?.accessToken || !requestedUserId) {
        invalidateAvatarRequest()
        clearAvatarDisplay()
        return ''
      }

      if (user.value && user.value.hasAvatar === false) {
        invalidateAvatarRequest()
        clearAvatarDisplay()
        await deleteAvatarCache(requestedUserId)
        return ''
      }

      if (currentAvatarUserId && currentAvatarUserId !== requestedUserId) clearAvatarDisplay()
      if (loadAvatarPromise && currentLoadUser === requestedUserId) return loadAvatarPromise

      const generation = ++avatarRequestGeneration
      currentLoadUser = requestedUserId
      const isCurrentRequest = () => avatarRequestGeneration === generation && user.value?.id === requestedUserId
      const request = (async () => {
        try {
          if (currentAvatarUserId !== requestedUserId || !avatarUrl.value) {
            const cachedBlob = await getAvatarCache(requestedUserId)
            if (!isCurrentRequest()) return avatarUrl.value
            if (cachedBlob) showAvatarBlob(requestedUserId, cachedBlob)
          }

          if (user.value?.hasAvatar === true) {
            try {
              const blob = await useAuthApi.getAvatarBlob()
              if (!isCurrentRequest()) return avatarUrl.value

              if (blob && blob.size > 0) {
                showAvatarBlob(requestedUserId, blob)
                await saveAvatarCache(requestedUserId, blob)
                return avatarUrl.value
              }

              // Contract uses HTTP 404 to signal an unset avatar. An empty 200
              // response is not authoritative and must not erase the offline copy.
              return avatarUrl.value
            } catch (error: any) {
              if (!isCurrentRequest()) return avatarUrl.value

              const status = error?.status ?? error?.problem?.status ?? error?.response?.status
              if (status === 404) {
                if (user.value && user.value.id === requestedUserId) {
                  user.value.hasAvatar = false
                }
                clearAvatarDisplay()
                await deleteAvatarCache(requestedUserId)
              }

              // 网络错误和服务端故障保留已显示的本地头像。
              return avatarUrl.value
            }
          }

          return avatarUrl.value
        } finally {
          if (avatarRequestGeneration === generation && currentLoadUser === requestedUserId) {
            currentLoadUser = null
            loadAvatarPromise = null
          }
        }
      })()
      loadAvatarPromise = request
      return request
    }

    async function setAvatarFromBlob(blob: Blob, expectedUserId: string): Promise<string> {
      const currentUserId = user.value?.id
      if (!user.value || !currentUserId || currentUserId !== expectedUserId || blob.size === 0) return avatarUrl.value

      user.value.hasAvatar = true
      invalidateAvatarRequest()
      const url = showAvatarBlob(currentUserId, blob)
      await saveAvatarCache(currentUserId, blob)
      return user.value?.id === currentUserId ? url : avatarUrl.value
    }

    async function clearAvatar(expectedUserId: string): Promise<void> {
      if (user.value?.id === expectedUserId || currentAvatarUserId === expectedUserId) {
        if (user.value && user.value.id === expectedUserId) {
          user.value.hasAvatar = false
        }
        invalidateAvatarRequest()
        clearAvatarDisplay()
      }
      await deleteAvatarCache(expectedUserId)
    }

    async function uploadAvatar(file: File): Promise<void> {
      const generation = loginGeneration.value
      const requestedUserId = user.value?.id
      await useAuthApi.uploadAvatar(file)
      if (loginGeneration.value !== generation || !requestedUserId || user.value?.id !== requestedUserId) {
        return
      }
      user.value.hasAvatar = true
      await setAvatarFromBlob(file, requestedUserId)
      void loadAvatar()
    }

    async function resetAvatar(): Promise<void> {
      const generation = loginGeneration.value
      const requestedUserId = user.value?.id
      await useAuthApi.resetAvatar()
      if (loginGeneration.value !== generation || !requestedUserId || user.value?.id !== requestedUserId) {
        return
      }
      user.value.hasAvatar = false
      await clearAvatar(requestedUserId)
    }

    function sendRegistrationEmailCode(data: EmailCodeRequest): Promise<void> {
      return useAuthApi.sendRegistrationEmailCode(data)
    }

    function sendPasswordResetEmailCode(data: EmailCodeRequest): Promise<void> {
      return useAuthApi.sendPasswordResetEmailCode(data)
    }

    function resetPassword(data: PasswordResetRequest): Promise<void> {
      return useAuthApi.resetPassword(data)
    }

    function changePassword(data: PasswordChangeRequest): Promise<void> {
      return useAuthApi.changePassword(data)
    }

    function listSessions(): Promise<SessionListResponse> {
      return useAuthApi.listSessions()
    }

    function revokeSession(sessionId: string): Promise<void> {
      return useAuthApi.revokeSession(sessionId)
    }

    function deleteAccount(data: AccountDeletionRequest): Promise<AccountDeletionResponse> {
      return useAuthApi.deleteAccount(data)
    }

    return {
      user,
      credentials,
      tokens,
      sessionId,
      serverSessionId,
      serverDeviceId,
      isHydrated,
      token,
      refreshToken,
      username,
      isAuthenticated,
      authStatus,
      loginGeneration,
      requiresReauthentication,
      setSession,
      applyRefresh,
      clearSession,
      requireReauthentication,
      login,
      register,
      sendRegistrationEmailCode,
      sendPasswordResetEmailCode,
      resetPassword,
      logout,
      fetchMe,
      changePassword,
      listSessions,
      revokeSession,
      deleteAccount,
      avatarUrl,
      setAvatarUrl,
      loadAvatar,
      setAvatarFromBlob,
      clearAvatar,
      uploadAvatar,
      resetAvatar,
    }
  },
  {
    persist: {
      key: 'auralis_auth_session',
      pick: ['user', 'credentials', 'serverDeviceId'],
      serializer: {
        serialize: ({ user, credentials, serverDeviceId }) => JSON.stringify({
          user, tokens: credentials.tokens, sessionId: credentials.sessionId, serverDeviceId,
        }),
        deserialize: (value) => {
          const { user, tokens, sessionId, serverDeviceId } = JSON.parse(value) as AuthResult
          return { user, credentials: { tokens, sessionId }, serverDeviceId }
        },
      },
      afterHydrate: (ctx: PiniaPluginContext) => {
        const store = ctx.store as unknown as {
          user: UserView | null
          credentials: { tokens: TokenPair | null; sessionId: string | null }
          sessionId: string | null
          serverDeviceId: string | null
          authStatus: AuthSessionStatus
          isHydrated: boolean
          loadAvatar(): Promise<string>
        }
        const wasReauthenticationRequired = store.authStatus === 'reauthentication-required'
        if (!isValidSession(store.user, store.credentials.tokens) || !store.credentials.sessionId || !store.serverDeviceId) {
          store.user = null
          store.credentials = { tokens: null, sessionId: null }
          store.sessionId = null
          store.serverDeviceId = null
          store.authStatus = wasReauthenticationRequired ? 'reauthentication-required' : 'anonymous'
        } else {
          store.sessionId = store.credentials.sessionId
          store.authStatus = 'authenticated'
          void store.loadAvatar()
        }
        store.isHydrated = true
      },
    },
  },
)
