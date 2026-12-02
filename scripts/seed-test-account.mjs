import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

const baseUrl = (process.env.AURALIS_SEED_BASE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '')
const testUsername = process.env.AURALIS_SEED_USERNAME || 'auralis_dev'
const testEmail = process.env.AURALIS_SEED_EMAIL || 'auralis_dev@example.com'
const testPassword = process.env.AURALIS_SEED_PASSWORD || 'AuralisDev#2026'
const displayName = process.env.AURALIS_SEED_DISPLAY_NAME || 'Auralis 联调测试账号'
const deviceKey = process.env.AURALIS_SEED_DEVICE_KEY || 'auralis-seed-device-2026'
const dbContainer = process.env.AURALIS_DB_CONTAINER || 'auralis-db'
const PUSH_BATCH_SIZE = 150

function escapeSqlLiteral(value) {
  return String(value).replace(/'/g, "''")
}

function tryParseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function requestJson(url, { method = 'GET', token, body } = {}) {
  const headers = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  const parsed = text ? tryParseJson(text) : null
  if (!res.ok) {
    const error = new Error(`HTTP ${res.status} from ${method} ${url}: ${text}`)
    error.status = res.status
    error.body = parsed ?? text
    throw error
  }
  return parsed
}

function bootstrapUserInDockerDb() {
  const userId = randomUUID()
  const normalizedUsername = testUsername.trim().toLowerCase()
  const normalizedEmail = testEmail.trim().toLowerCase()
  const sql = [
    'CREATE EXTENSION IF NOT EXISTS pgcrypto;',
    'INSERT INTO users (',
    '  id, username, normalized_username, email, credential_generation,',
    '  password_hash, display_name, status, version, created_at, updated_at',
    ') VALUES (',
    `  '${escapeSqlLiteral(userId)}',`,
    `  '${escapeSqlLiteral(testUsername.trim())}',`,
    `  '${escapeSqlLiteral(normalizedUsername)}',`,
    `  '${escapeSqlLiteral(normalizedEmail)}',`,
    '  0,',
    `  '{bcrypt}' || crypt('${escapeSqlLiteral(testPassword)}', gen_salt('bf', 10)),`,
    `  '${escapeSqlLiteral(displayName.trim())}',`,
    "  'ACTIVE', 0, NOW(), NOW()",
    ') ON CONFLICT DO NOTHING;',
  ].join('\n')

  execFileSync(
    'docker',
    ['exec', '-i', dbContainer, 'sh', '-c', 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
    { input: sql, stdio: ['pipe', 'pipe', 'inherit'] },
  )
}

async function authenticate() {
  const payload = {
    username: testUsername,
    password: testPassword,
    clientDeviceKey: deviceKey,
    deviceName: 'Auralis Seed Device',
    platform: 'WINDOWS',
  }

  try {
    return await requestJson(`${baseUrl}/api/auth/login`, { method: 'POST', body: payload })
  } catch (error) {
    if (error.status !== 401 || process.env.AURALIS_SEED_BOOTSTRAP_DB === '0') {
      throw error
    }
    console.log(`Account "${testUsername}" not found; bootstrapping verified ACTIVE dev user in ${dbContainer}...`)
    bootstrapUserInDockerDb()
    return requestJson(`${baseUrl}/api/auth/login`, { method: 'POST', body: payload })
  }
}

async function fetchSnapshotItems(resourceType, token) {
  const items = []
  let cursor = null
  do {
    const url = new URL(`${baseUrl}/api/sync/snapshot/pages`)
    url.searchParams.set('resourceType', resourceType)
    url.searchParams.set('limit', '500')
    if (cursor) url.searchParams.set('cursor', cursor)
    const page = await requestJson(url.toString(), { token })
    if (Array.isArray(page?.items)) items.push(...page.items)
    cursor = page?.hasMore && page?.nextCursor ? page.nextCursor : null
  } while (cursor)
  return items.filter((item) => !item?.deletedAt)
}

async function pushMutationsBatched(token, serverDeviceId, mutations) {
  if (mutations.length === 0) return []
  const applied = []
  for (let i = 0; i < mutations.length; i += PUSH_BATCH_SIZE) {
    const batch = mutations.slice(i, i + PUSH_BATCH_SIZE)
    const response = await requestJson(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      token,
      body: { serverDeviceId, mutations: batch },
    })
    const results = response?.results || []
    if (results.length !== batch.length) {
      throw new Error(`Unexpected push response length: expected ${batch.length}, got ${results.length}`)
    }
    for (const item of results) {
      if (item.decision !== 'APPLIED') {
        throw new Error(
          `Sync mutation failed: ${item.resourceType}/${item.resourceId} (${item.mutationType}) => ${item.decision} (${item.code || 'NO_CODE'})`,
        )
      }
      applied.push(item)
    }
  }
  return applied
}

async function fetchFocusSessions(token) {
  const items = []
  let afterSeq = 0
  while (true) {
    const url = new URL(`${baseUrl}/api/focus-sessions`)
    url.searchParams.set('afterSeq', String(afterSeq))
    url.searchParams.set('limit', '500')
    const page = await requestJson(url.toString(), { token })
    const batch = Array.isArray(page?.items) ? page.items : []
    items.push(...batch)
    if (!page?.hasMore || typeof page?.nextSeq !== 'number' || page.nextSeq <= afterSeq) break
    afterSeq = page.nextSeq
  }
  return items
}

async function run() {
  console.log(`1. Authenticating dev account: ${testUsername} (${testEmail})...`)
  const auth = await authenticate()
  const token = auth.tokens.accessToken
  const serverDeviceId = auth.serverDeviceId
  console.log(`Authenticated user=${auth.user.id}, serverDeviceId=${serverDeviceId}`)

  const subjects = [
    { name: '高等数学', description: '极限、微积分、线性代数与概率基础' },
    { name: '数据结构与算法', description: '复杂度、树、图、查找与排序' },
    { name: '计算机网络', description: 'TCP/IP、HTTP、路由与网络安全' },
    { name: '英语阅读', description: '学术阅读、词汇、长难句与写作素材' },
    { name: '数据库系统', description: '关系模型、SQL、索引、事务与并发' },
    { name: '操作系统', description: '进程、线程、内存、文件系统与并发控制' },
    { name: '编译原理', description: '词法分析、语法分析、语义检查与代码生成' },
    { name: '软件工程', description: '需求、设计、测试、版本控制与交付' },
    { name: '概率统计', description: '概率模型、随机变量、估计与假设检验' },
    { name: '机器学习基础', description: '特征、回归、分类、评估与过拟合' },
    { name: '信息安全', description: '身份认证、密码学、Web 安全与风险分析' },
    { name: '项目管理', description: '范围、进度、风险、协作与复盘' },
  ]

  console.log('2. Seeding 12 subjects via POST /api/sync/push...')
  const existingSubjects = await fetchSnapshotItems('SUBJECT', token)
  const subjectIds = new Map(existingSubjects.map((s) => [s.name, s.id]))
  const subjectMutations = []
  for (let i = 0; i < subjects.length; i++) {
    const item = subjects[i]
    if (subjectIds.has(item.name)) continue
    const id = randomUUID()
    subjectIds.set(item.name, id)
    subjectMutations.push({
      clientMutationId: randomUUID(),
      resourceType: 'SUBJECT',
      resourceId: id,
      mutationType: 'CREATE',
      baseVersion: 0,
      payload: {
        name: item.name,
        description: item.description,
        iconKey: 'book-open',
        sortKey: String(i).padStart(3, '0'),
      },
    })
  }
  await pushMutationsBatched(token, serverDeviceId, subjectMutations)
  console.log(`Subjects ready: ${subjectIds.size} total (${subjectMutations.length} created).`)

  const taskTemplates = [
    '整理本章核心概念并写出一页复习提纲',
    '完成一组基础练习并记录错误原因',
    '阅读资料，提取三个关键定义',
    '用自己的话解释一个容易混淆的知识点',
    '完成一次限时训练并复盘耗时',
    '整理公式、命令或 API 的使用边界',
    '对比两个相近概念并制作判断清单',
    '完成本周资料的阶段性总结',
    '回顾已完成内容并标记待复习部分',
    '整理取消任务的后续补做计划',
    '把本节内容改写成五道自测题',
    '找出一个反例并解释它为什么成立',
    '完成一次错题归因并提出改进动作',
    '整理本主题与前置知识的依赖关系',
    '用表格比较三种方案的优缺点',
    '完成一页术语卡片并标注易错点',
    '阅读一份补充资料并写出摘要',
    '对本周学习结果做一次自评',
    '准备一次三分钟口头讲解',
    '把知识点应用到一个小型案例',
  ]

  // 任务时长严格约束为整半小时（30、60、90、120 分钟），排期窗口为每日 08:00 至 22:30
  const durations = [30, 60, 90, 120]
  const dailyTimeSlots = ['08:30', '10:30', '14:00', '16:00', '19:00', '21:00']

  console.log('3. Seeding 240 tasks via POST /api/sync/push...')
  const existingTasks = await fetchSnapshotItems('TASK', token)
  const existingTaskKeys = new Set(existingTasks.map((t) => `${t.subjectId}::${t.title}`))
  const allTaskIds = existingTasks.map((t) => t.id)

  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const taskMutations = []
  let taskIndexGlobal = 0
  let scheduleSlotIndex = 0
  let scheduledCount = 0

  for (let subjectIndex = 0; subjectIndex < subjects.length; subjectIndex++) {
    const subjectName = subjects[subjectIndex].name
    const subjectId = subjectIds.get(subjectName)
    for (let taskIndex = 0; taskIndex < 20; taskIndex++) {
      let status = 'TODO'
      if (taskIndex >= 16 && taskIndex < 18) {
        status = 'DONE'
      } else if (taskIndex >= 18) {
        status = 'CANCELLED'
      } else if ((taskIndex + subjectIndex) % 7 === 0) {
        status = 'IN_PROGRESS'
      }

      let scheduledAt = null
      let dueAt = null

      if (taskIndex < 4) {
        const dayOffset = Math.floor(scheduleSlotIndex / dailyTimeSlots.length)
        const timeStr = dailyTimeSlots[scheduleSlotIndex % dailyTimeSlots.length]
        const [hours, minutes] = timeStr.split(':').map(Number)
        const targetDate = new Date(today)
        targetDate.setDate(today.getDate() + dayOffset)
        targetDate.setHours(hours, minutes, 0, 0)
        scheduledAt = targetDate.toISOString()
        scheduleSlotIndex++
        scheduledCount++
      } else if (taskIndex >= 4 && taskIndex < 16 && taskIndex % 2 === 1) {
        const dueDayOffset = 1 + ((taskIndex + subjectIndex) % 7)
        const targetDueDate = new Date(today)
        targetDueDate.setDate(today.getDate() + dueDayOffset)
        targetDueDate.setHours(20, 0, 0, 0)
        dueAt = targetDueDate.toISOString()
      }

      const title = `${subjectName}：${taskTemplates[taskIndex]}`
      const key = `${subjectId}::${title}`
      if (!existingTaskKeys.has(key)) {
        const taskId = randomUUID()
        allTaskIds.push(taskId)
        taskMutations.push({
          clientMutationId: randomUUID(),
          resourceType: 'TASK',
          resourceId: taskId,
          mutationType: 'CREATE',
          baseVersion: 0,
          payload: {
            subjectId,
            title,
            description: `测试数据：${subjectName} 第 ${taskIndex + 1} 项学习任务，用于验证时间轴、状态筛选和任务详情。`,
            status,
            scheduledAt,
            dueAt,
            durationMinutes: durations[taskIndexGlobal % durations.length],
            location: null,
            sortKey: String(taskIndexGlobal).padStart(3, '0'),
          },
        })
      }
      taskIndexGlobal++
    }
  }
  await pushMutationsBatched(token, serverDeviceId, taskMutations)
  console.log(`Tasks ready: ${existingTasks.length + taskMutations.length} total (${taskMutations.length} created, ${scheduledCount} scheduled).`)

  console.log('4. Seeding 12 standalone subject notes via POST /api/sync/push...')
  const existingNotes = await fetchSnapshotItems('NOTE', token)
  const existingNoteKeys = new Set(existingNotes.map((n) => `${n.subjectId}::${n.title}`))
  const noteMutations = []
  for (const subject of subjects) {
    const subjectId = subjectIds.get(subject.name)
    const title = `${subject.name} 学习总览笔记`
    if (existingNoteKeys.has(`${subjectId}::${title}`)) continue
    noteMutations.push({
      clientMutationId: randomUUID(),
      resourceType: 'NOTE',
      resourceId: randomUUID(),
      mutationType: 'CREATE',
      baseVersion: 0,
      payload: {
        subjectId,
        sourceId: null,
        noteKind: 'STANDALONE',
        title,
        contentMarkdown: [
          `# ${subject.name} 学习总览`,
          '',
          `> ${subject.description}`,
          '',
          '## 本阶段重点',
          '- 梳理核心定义与前提条件，记录易混淆对比；',
          '- 结合知识块完成主动回忆与间隔复习；',
          '- 每次番茄专注后补录关键结论与错题复盘。',
        ].join('\n'),
        sourceIngestionRevision: null,
      },
    })
  }
  await pushMutationsBatched(token, serverDeviceId, noteMutations)
  console.log(`Notes ready: ${existingNotes.length + noteMutations.length} total (${noteMutations.length} created).`)

  console.log('5. Seeding 10 completed focus sessions via POST /api/focus-sessions...')
  const existingFocus = await fetchFocusSessions(token)
  const focusSpecs = [
    { dayOffset: 0, minutesAgo: 180, durationMin: 25, linkTask: true },
    { dayOffset: 0, minutesAgo: 90, durationMin: 30, linkTask: true },
    { dayOffset: 1, hour: 10, durationMin: 45, linkTask: true },
    { dayOffset: 1, hour: 15, durationMin: 25, linkTask: false },
    { dayOffset: 2, hour: 9, durationMin: 40, linkTask: true },
    { dayOffset: 2, hour: 20, durationMin: 30, linkTask: true },
    { dayOffset: 3, hour: 14, durationMin: 25, linkTask: true },
    { dayOffset: 4, hour: 11, durationMin: 35, linkTask: false },
    { dayOffset: 4, hour: 19, durationMin: 45, linkTask: true },
    { dayOffset: 5, hour: 16, durationMin: 30, linkTask: true },
  ]

  let focusCreated = 0
  if (existingFocus.length < focusSpecs.length) {
    for (let i = existingFocus.length; i < focusSpecs.length; i++) {
      const spec = focusSpecs[i]
      const durationSeconds = spec.durationMin * 60
      let endedAt
      if (spec.dayOffset === 0) {
        endedAt = new Date(Date.now() - spec.minutesAgo * 60_000)
      } else {
        endedAt = new Date(today)
        endedAt.setDate(today.getDate() - spec.dayOffset)
        endedAt.setHours(spec.hour, 30, 0, 0)
      }
      const startedAt = new Date(endedAt.getTime() - durationSeconds * 1000)
      const taskId = spec.linkTask && allTaskIds.length > 0 ? allTaskIds[i % allTaskIds.length] : null
      await requestJson(`${baseUrl}/api/focus-sessions`, {
        method: 'POST',
        token,
        body: {
          clientSessionId: randomUUID(),
          taskId,
          startedAt: startedAt.toISOString(),
          endedAt: endedAt.toISOString(),
          durationSeconds,
          completed: true,
        },
      })
      focusCreated++
    }
  }
  console.log(`Focus sessions ready: ${existingFocus.length + focusCreated} total (${focusCreated} created).`)
  console.log(`\nDev login credentials: username="${testUsername}" (or "${testEmail}"), password="${testPassword}"`)
}

run().catch((err) => {
  console.error('Error during seeding:', err.message || err)
  process.exit(1)
})
