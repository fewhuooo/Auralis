import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const root = new URL('../src/', import.meta.url)

test('TaskCreateDialog integrates Zen date picker with due date support', async () => {
  const dialogSrc = await readFile(new URL('components/task/TaskCreateDialog.vue', root), 'utf8')

  // Template checks
  assert.match(dialogSrc, /<el-date-picker[\s\S]*?v-model="form\.due"/, 'TaskCreateDialog must bind form.due to el-date-picker')
  assert.match(dialogSrc, /class="zen-date-picker"/, 'TaskCreateDialog date picker must reuse zen-date-picker class')
  assert.match(dialogSrc, /popper-class="zen-date-popper"/, 'TaskCreateDialog date picker must use zen-date-popper class')
  assert.match(dialogSrc, /format="YYYY-MM-DD"/, 'TaskCreateDialog date picker must display YYYY-MM-DD')
  assert.match(dialogSrc, /value-format="YYYY-MM-DD"/, 'TaskCreateDialog date picker value must format as YYYY-MM-DD')

  // Script checks
  assert.match(dialogSrc, /defaultDue\?: string/, 'TaskCreateDialog props must accept optional defaultDue')
  assert.match(dialogSrc, /due\?: string/, 'TaskCreateDialog emit must declare optional due')
  assert.match(dialogSrc, /dueAt\?: string/, 'TaskCreateDialog emit must declare optional dueAt')
  assert.match(dialogSrc, /form\.due = props\.defaultDue \|\| ''/, 'TaskCreateDialog resetForm must populate form.due from props')
  assert.match(dialogSrc, /import \{ localDateEndOfDay \} from '@\/services\/taskViewRules'/, 'TaskCreateDialog must use the shared local-date conversion')
  assert.match(dialogSrc, /const dueAt = dueAtFromInput\(due\)/, 'TaskCreateDialog must format the selected date at submit time')
  assert.match(dialogSrc, /function dueAtFromInput\(due\?: string\)[\s\S]*?due\.includes\('T'\) \? due : localDateEndOfDay\(due\)\?\.toISOString\(\)/, 'date-only input must become local end of day while timestamp input stays exact')

  const helperStart = dialogSrc.indexOf('function dueAtFromInput(')
  const helperEnd = dialogSrc.indexOf('const handleSubmit', helperStart)
  const helperJs = ts.transpile(dialogSrc.slice(helperStart, helperEnd), { target: ts.ScriptTarget.ES2022 })
  const localDateEndOfDay = (value) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (!match) return undefined
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999)
    return date.getFullYear() === Number(match[1]) && date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[3])
      ? date
      : undefined
  }
  const dueAtFromInput = runInNewContext(`${helperJs}; dueAtFromInput`, { localDateEndOfDay })
  const dateOnly = '2099-10-06'
  assert.equal(dueAtFromInput(dateOnly), new Date(2099, 9, 6, 23, 59, 59, 999).toISOString())
  assert.equal(dueAtFromInput('2099-10-06T00:00:00.000+08:00'), '2099-10-06T00:00:00.000+08:00')

  // Style checks (Zen styling consistent with Asset page)
  assert.match(dialogSrc, /:deep\(\.zen-date-picker\)/, 'TaskCreateDialog styles must override .zen-date-picker')
  assert.match(dialogSrc, /:global\(\.zen-date-popper\.el-popper\)/, 'TaskCreateDialog styles must theme .zen-date-popper popup')
  assert.match(dialogSrc, /var\(--color-bg-tertiary,\s*#FAF7F2\)/, 'TaskCreateDialog date picker must use warm ivory paper background')
})

test('Dashboard, Timeline and SubjectWorkspace forward dueAt on task creation', async () => {
  const dashboardSrc = await readFile(new URL('views/Dashboard/useDashboardTaskPopover.ts', root), 'utf8')
  const timelineSrc = await readFile(new URL('views/Timeline/index.vue', root), 'utf8')
  const workspaceSrc = await readFile(new URL('views/SubjectWorkspace/useWorkspaceTaskCreation.ts', root), 'utf8')

  // Dashboard
  assert.match(dashboardSrc, /const handleAddTask = async \(taskData: \{[\s\S]*?dueAt\?: string[\s\S]*?\}\)/, 'Dashboard handleAddTask must accept dueAt')
  assert.match(dashboardSrc, /await taskStore\.addTask\(\{[\s\S]*?dueAt: taskData\.dueAt[\s\S]*?\}\)/, 'Dashboard handleAddTask must pass dueAt to taskStore.addTask')

  // Timeline
  assert.match(timelineSrc, /const handleCreateTask = async \(taskData: \{[\s\S]*?dueAt\?: string[\s\S]*?\}\)/, 'Timeline handleCreateTask must accept dueAt')
  assert.match(timelineSrc, /await taskStore\.addTask\(\{[\s\S]*?dueAt: taskData\.dueAt[\s\S]*?\}\)/, 'Timeline handleCreateTask must pass dueAt to taskStore.addTask')

  // SubjectWorkspace
  assert.match(workspaceSrc, /const handleAddTask = async \(taskData: \{[\s\S]*?dueAt\?: string[\s\S]*?\}\)/, 'SubjectWorkspace handleAddTask must accept dueAt')
  assert.match(workspaceSrc, /await taskStore\.addTask\(\{[\s\S]*?dueAt: taskData\.dueAt[\s\S]*?\}\)/, 'SubjectWorkspace handleAddTask must pass dueAt to taskStore.addTask')
})
