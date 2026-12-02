import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'
import { createPinia, disposePinia, setActivePinia } from 'pinia'

import {
  clearReauthenticationNotice,
  hasReauthenticationNotice,
  isPublicAuthPath,
  markReauthenticationNotice,
  shouldBlockProtectedRequest,
} from '../src/auth/authSessionState.ts'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const subPath = specifier.slice(2)
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts'
    return nextResolve(new URL(withExt, '${srcRootUrl}').href, context)
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../'))
    && context.parentURL
    && !specifier.endsWith('.ts')
    && !specifier.endsWith('.js')
    && !specifier.endsWith('.mjs')) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context)
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

function createMockStorage() {
  const map = new Map()
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
    removeItem(key) {
      map.delete(key)
    },
  }
}

test('blocks protected requests while allowing login and registration recovery paths', () => {
  assert.equal(isPublicAuthPath('/api/auth/login'), true)
  assert.equal(isPublicAuthPath('/api/auth/register'), true)
  assert.equal(isPublicAuthPath('/api/auth/refresh'), true)
  assert.equal(isPublicAuthPath('/api/auth/logout'), false)
  assert.equal(isPublicAuthPath('/api/assets/asset-1/download-url'), false)
  assert.equal(shouldBlockProtectedRequest('/api/auth/login', true), false)
  assert.equal(shouldBlockProtectedRequest('/api/auth/refresh', true), false)
  assert.equal(shouldBlockProtectedRequest('/api/assets/asset-1/download-url', true), true)
  assert.equal(shouldBlockProtectedRequest('/actuator/health', true), false)
})

test('reauthentication notice helpers persist across reload storage and clear cleanly', () => {
  const storage = createMockStorage()
  assert.equal(hasReauthenticationNotice(storage), false)
  markReauthenticationNotice(storage)
  assert.equal(hasReauthenticationNotice(storage), true)
  clearReauthenticationNotice(storage)
  assert.equal(hasReauthenticationNotice(storage), false)
})

test('useAuthStore marks reauthentication notice on expiry and clears it on login or session clear', async () => {
  const originalSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const storage = createMockStorage()
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: storage,
    configurable: true,
    writable: true,
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  try {
    const { useAuthStore } = await import('../src/store/useAuthStore.ts')
    const authStore = useAuthStore()
    assert.equal(hasReauthenticationNotice(), false)

    authStore.requireReauthentication()
    assert.equal(authStore.requiresReauthentication, true)
    assert.equal(hasReauthenticationNotice(), true)

    authStore.setSession({
      user: { id: 'user-reauth', username: 'alice', hasAvatar: false },
      tokens: { accessToken: 'access-1', refreshToken: 'refresh-1' },
      sessionId: 'session-1',
      serverDeviceId: 'device-1',
    })
    assert.equal(authStore.isAuthenticated, true)
    assert.equal(hasReauthenticationNotice(), false)

    authStore.requireReauthentication()
    assert.equal(hasReauthenticationNotice(), true)
    authStore.clearSession()
    assert.equal(hasReauthenticationNotice(), false)
  } finally {
    disposePinia(pinia)
    setActivePinia(undefined)
    if (originalSessionStorage) {
      Object.defineProperty(globalThis, 'sessionStorage', originalSessionStorage)
    } else {
      delete globalThis.sessionStorage
    }
  }
})
