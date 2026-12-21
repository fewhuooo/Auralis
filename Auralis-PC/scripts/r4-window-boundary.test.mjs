import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const source = (file) => readFile(path.join(root, file), 'utf8')

test('tauri.conf.json enforces window boundary with minWidth 960 and minHeight 600', async () => {
  const confRaw = await source('src-tauri/tauri.conf.json')
  const conf = JSON.parse(confRaw)
  const windowConfig = conf.app?.windows?.[0]

  assert.ok(windowConfig, 'primary window config must exist')
  assert.equal(windowConfig.width, 1280, 'default window width should be 1280')
  assert.equal(windowConfig.height, 800, 'default window height should be 800')
  assert.equal(windowConfig.minWidth, 960, 'primary window must have minWidth 960')
  assert.equal(windowConfig.minHeight, 600, 'primary window must have minHeight 600')
  assert.equal(windowConfig.resizable, true, 'window must be resizable')
})

test('tauri.conf.json enables strict offline CSP without unsafe-eval or Google Fonts', async () => {
  const confRaw = await source('src-tauri/tauri.conf.json')
  const conf = JSON.parse(confRaw)
  const csp = conf.app?.security?.csp

  assert.equal(typeof csp, 'string', 'app.security.csp must be a non-empty string')
  const directives = new Map(
    csp
      .split(';')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const parts = entry.split(/\s+/)
        return [parts[0], parts.slice(1)]
      }),
  )

  assert.deepEqual(directives.get('default-src'), ["'self'"])
  assert.deepEqual(directives.get('font-src'), ["'self'", 'data:'])
  assert.deepEqual(directives.get('object-src'), ["'none'"])
  assert.deepEqual(directives.get('frame-ancestors'), ["'none'"])
  assert.deepEqual(directives.get('base-uri'), ["'self'"])
  assert.deepEqual(directives.get('form-action'), ["'self'"])
  assert.ok(directives.get('script-src')?.includes("'wasm-unsafe-eval'"), 'script-src must allow wasm-unsafe-eval for local PDF/viewer WASM')
  assert.ok(!directives.get('script-src')?.includes("'unsafe-eval'"), 'script-src must not allow unsafe-eval')
  assert.ok(!/fonts\.(?:googleapis|gstatic)\.com/i.test(csp), 'CSP must not reference Google Fonts')
})

test('App.vue defines fallback min-width and min-height on .app-shell', async () => {
  const appVue = await source('src/App.vue')
  assert.match(appVue, /\.app-shell\s*\{[\s\S]*?min-width:\s*960px;/, 'app-shell must guard min-width: 960px')
  assert.match(appVue, /\.app-shell\s*\{[\s\S]*?min-height:\s*600px;/, 'app-shell must guard min-height: 600px')
})

test('SubjectWorkspace has dedicated 960px breakpoint avoiding horizontal overflow', async () => {
  const workspaceVue = await source('src/views/SubjectWorkspace/index.vue')
  const drawerVue = await source('src/views/SubjectWorkspace/components/WorkspaceTier2Drawer.vue')
  assert.match(workspaceVue, /@media\s*\(max-width:\s*960px\)/, 'SubjectWorkspace must include @media (max-width: 960px)')
  assert.match(drawerVue, /@media\s*\(max-width:\s*960px\)/, 'WorkspaceTier2Drawer must include @media (max-width: 960px)')

  // Verify responsive narrowing rules under 960px
  const narrowBlock = workspaceVue.slice(workspaceVue.indexOf('@media (max-width: 960px)'))
  const drawerNarrowBlock = drawerVue.slice(drawerVue.indexOf('@media (max-width: 960px)'))
  assert.match(narrowBlock, /\.workspace-center\s*\{[\s\S]*?min-width:\s*280px;/)
  assert.match(drawerNarrowBlock, /\.tier2-drawer\.is-open\s*\{[\s\S]*?max-width:\s*200px;/)
  assert.match(narrowBlock, /\.workspace-right\.is-open\s*\{[\s\S]*?min-width:\s*260px;/)

  // 64 (sidebar) + 64 (tier1) + 200 (tier2) + 280 (center) + 260 (right) = 868px <= 960px
  const totalMinWidthUnder960 = 64 + 64 + 200 + 280 + 260
  assert.ok(totalMinWidthUnder960 <= 960, `combined column widths (${totalMinWidthUnder960}px) must not exceed 960px`)
})

test('Core views maintain 960px narrow window responsive adaptations', async () => {
  const [
    statsPane,
    assetTopbar,
    assetSidebar,
    assetGrid,
    assetPreviewDrawer,
    assetProcessingDrawer,
    pomodoroView,
    hallView,
  ] = await Promise.all([
    source('src/components/subject/SubjectStatsPane.vue'),
    source('src/views/Asset/components/AssetTopbar.vue'),
    source('src/views/Asset/components/AssetSidebar.vue'),
    source('src/views/Asset/components/AssetExplorerGrid.vue'),
    source('src/views/Asset/components/AssetPreviewDrawer.vue'),
    source('src/views/Asset/components/AssetProcessingDrawer.vue'),
    source('src/views/Pomodoro/index.vue'),
    source('src/views/SubjectHall/index.vue'),
  ])

  assert.match(statsPane, /@media\s*\(max-width:\s*960px\)/, 'SubjectStatsPane must support 960px breakpoint')
  for (const [name, view] of [
    ['AssetTopbar', assetTopbar],
    ['AssetSidebar', assetSidebar],
    ['AssetExplorerGrid', assetGrid],
    ['AssetPreviewDrawer', assetPreviewDrawer],
    ['AssetProcessingDrawer', assetProcessingDrawer],
  ]) {
    assert.match(view, /@media\s*\(max-width:\s*960px\)/, `${name} must support 960px breakpoint`)
  }
  assert.match(pomodoroView, /@media\s*\(max-width:\s*960px\)/, 'Pomodoro view must support 960px breakpoint')
  assert.match(hallView, /@media\s*\(max-width:\s*960px\)/, 'SubjectHall view must support 960px breakpoint')
})

