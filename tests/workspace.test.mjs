import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const server = await createServer({
  configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom',
})
after(() => server.close())
const local = new Map()
Object.defineProperty(globalThis, 'window', { value: {}, configurable: true })
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: key => local.get(key) ?? null,
    setItem: (key, value) => local.set(key, value),
  },
  configurable: true,
})
const model = await server.ssrLoadModule('/src/model.ts')
const storage = await server.ssrLoadModule('/src/storage.ts')
const { makeBlock, customNodes } = await server.ssrLoadModule('/src/editor-nodes.tsx')
const { Equation } = await server.ssrLoadModule('/src/Equation.tsx')
const schema = getSchema([StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { protocols: model.pageLinkProtocols } }), ...customNodes])

test('seeded pages and journal template are valid TipTap documents', () => {
  const workspace = model.initialWorkspace()
  assert.equal(workspace.theme, 'dark')
  for (const page of workspace.pages) schema.nodeFromJSON(page.content).check()
  schema.nodeFromJSON(model.journalDocument()).check()
  const study = workspace.pages.find(page => page.id === 'operating-systems')
  assert.equal(study.parent, 'programming')
  assert.match(model.textOf(study.content), /process is a program in execution/)
})

test('block transformations preserve text and produce schema-valid nodes', () => {
  const source = model.taskList('One task', 'Another task')
  const variants = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'toggle', 'blockquote', 'callout', 'image', 'video', 'attachment', 'bookmark', 'codeBlock', 'table', 'horizontalRule', 'equation', 'columns']
  for (const type of variants) schema.nodeFromJSON(model.doc(makeBlock(type, source, type === 'heading' ? 2 : undefined))).check()
  assert.equal(model.textOf(makeBlock('paragraph', source)), 'One task\nAnother task')
  assert.equal(model.textOf(makeBlock('codeBlock', source)), 'One task\nAnother task')
  assert.equal(makeBlock('table', source).content[0].content[0].content.length, 2)
})

test('archive keeps descendants for restoration and backlinks preserve block targets', () => {
  const parent = model.newPage({ id: 'parent' })
  const child = model.newPage({ id: 'child', parent: parent.id })
  const grandchild = model.newPage({ id: 'grandchild', parent: child.id })
  const pages = [parent, child, grandchild]
  assert.deepEqual([...model.subtree(pages, parent.id)], ['parent', 'child', 'grandchild'])
  parent.removed = 'archive'
  assert.equal(model.visible(grandchild, pages), false)
  parent.removed = ''
  assert.equal(model.visible(grandchild, pages), true)
  const linked = model.doc({ type: 'paragraph', content: [{ type: 'text', text: 'Go to child', marks: [{ type: 'link', attrs: { href: 'eduspace://page/child#block-1' } }] }] })
  assert.equal(model.linksTo(linked, 'child'), true)
  assert.equal(model.pageLink('child', 'block-1'), 'redspace://page/child#block-1')
  assert.deepEqual(model.parsePageLink('redspace://page/child#block-1'), { id: 'child', block: 'block-1' })
  assert.deepEqual(model.parsePageLink('eduspace://page/child#block-1'), { id: 'child', block: 'block-1' })
  assert.equal(model.parsePageLink('https://example.com/page/child'), null)
  assert.equal(model.linksTo(linked, 'parent'), false)
  schema.nodeFromJSON(linked).check()
})

test('local preview saves and reloads edits, preferences, task rows, and revision history', async () => {
  const workspace = await storage.loadWorkspace()
  const page = model.newPage({ title: 'Concurrency notes', content: model.doc(model.p('Priority scheduling')) })
  workspace.pages.push(page)
  workspace.current = page.id
  workspace.theme = 'light'
  workspace.automaticBackupDays = 3
  await storage.saveWorkspace(workspace)
  page.content = model.doc(model.p('Round-robin scheduling'))
  workspace.databases['all-tasks'].rows[0].values.status = 'Done'
  await storage.saveWorkspace(workspace)
  const reloaded = await storage.loadWorkspace()
  const restored = reloaded.pages.find(item => item.id === page.id)
  assert.equal(reloaded.current, page.id)
  assert.equal(reloaded.theme, 'light')
  assert.equal(reloaded.automaticBackupDays, 3)
  assert.equal(reloaded.databases['all-tasks'].rows[0].values.status, 'Done')
  assert.ok((await storage.searchPages('Round-robin', reloaded)).includes(page.id))
  assert.equal(model.textOf((await storage.getHistory(page.id))[0].page.content), 'Priority scheduling')
  assert.match(storage.markdown(restored), /^# Concurrency notes\n\nRound-robin scheduling/)
})

test('equations render MathML for powers, subscripts, and fractions', () => {
  const html = renderToStaticMarkup(createElement(Equation, { source: String.raw`\frac{x_i^2}{\sqrt{2}}` }))
  for (const tag of ['math', 'mfrac', 'msubsup', 'msqrt']) assert.match(html, new RegExp(`<${tag}[ >]`))
})

test('Markdown import produces editable task, code, table, and linked text blocks', async () => {
  const { importMarkdown } = await server.ssrLoadModule('/src/markdown.ts')
  const source = '# Exam prep\n\n## Notes\n\n- [x] Read chapter\n- [ ] Practice\n\n```js\nconst time = 4\n```\n\n| Name | Score |\n| --- | --- |\n| Run 1 | 10 |\n\n[Resource](https://example.com)'
  const page = importMarkdown(source)
  assert.equal(page.title, 'Exam prep')
  const document = schema.nodeFromJSON(page.content)
  document.check()
  assert.deepEqual(page.content.content.map(node => node.type), ['heading', 'taskList', 'codeBlock', 'table', 'paragraph'])
  assert.equal(page.content.content[1].content[0].attrs.checked, true)
  assert.match(storage.markdown({ title: page.title, content: page.content }), /\| --- \| --- \|/)
})

test('task alarms persist, snooze as a new occurrence, and stop after completion or deletion', async () => {
  const { activeTaskAlarms, alarmsForTasks, updateTaskAlarm } = await server.ssrLoadModule('/src/task-alarms.ts')
  let workspace = model.initialWorkspace()
  const [first, second, done] = workspace.databases['all-tasks'].rows
  const now = 1_800_000_000_000
  workspace = updateTaskAlarm(workspace, first.id, now)
  workspace = updateTaskAlarm(workspace, second.id, now + 60_000)
  assert.equal(updateTaskAlarm(workspace, done.id, now), workspace)
  assert.deepEqual(activeTaskAlarms(workspace).map(alarm => alarm.taskId), [first.id, second.id])
  await storage.saveWorkspace(workspace)
  workspace = await storage.loadWorkspace()
  const original = workspace.taskAlarms[first.id]
  workspace = updateTaskAlarm(workspace, first.id, now + 600_000, original.id)
  assert.notEqual(workspace.taskAlarms[first.id].id, original.id)
  assert.equal(updateTaskAlarm(workspace, first.id, null, original.id), workspace)
  assert.deepEqual(activeTaskAlarms(workspace).map(alarm => alarm.taskId), [second.id, first.id])
  const secondAlarm = workspace.taskAlarms[second.id]
  workspace = updateTaskAlarm(workspace, second.id, null, secondAlarm.id)
  assert.equal(Object.hasOwn(workspace.taskAlarms, second.id), false)
  const database = { ...workspace.databases['all-tasks'], rows: [{ ...first, values: { ...first.values, status: 'Done' } }] }
  assert.deepEqual(alarmsForTasks(workspace.taskAlarms, database), {})
  workspace.databases['all-tasks'] = database
  assert.deepEqual(activeTaskAlarms(workspace), [])
})

test('task alarm date picker round-trips local time and rejects stale or invalid dates', async () => {
  const { alarmInput, defaultAlarmInput, parseAlarmInput } = await server.ssrLoadModule('/src/task-alarms.ts')
  const now = new Date(2026, 11, 6, 10, 15).getTime()
  const tomorrow = new Date(2026, 11, 7, 9, 0).getTime()
  assert.equal(defaultAlarmInput('2026-12-07', now), '2026-12-07T09:00')
  assert.equal(parseAlarmInput(alarmInput(tomorrow), now), tomorrow)
  assert.equal(parseAlarmInput('2026-12-06T10:15', now), null)
  assert.equal(parseAlarmInput('2026-02-30T11:00', new Date(2026, 0, 1).getTime()), null)
  assert.equal(defaultAlarmInput('2026-12-06', now), '2026-12-06T10:30')
})
