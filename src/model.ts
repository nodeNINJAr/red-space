import type { JSONContent } from '@tiptap/core'

export type PageKind = 'note' | 'folder' | 'subject' | 'journal' | 'resources' | 'database'
export type Page = {
  id: string
  parent: string | null
  section: string
  title: string
  icon: string
  cover: string
  kind: PageKind
  favorite: boolean
  removed: '' | 'trash' | 'archive'
  status: string
  subject: string
  tags: string
  updated: number
  properties?: boolean
  content: JSONContent
}
export type Property = { id: string; name: string; width: number; type: 'text' | 'date' | 'status' }
export type TaskAlarm = { id: string; at: number }
export type Entry = { id: string; values: Record<string, string> }
export type DatabaseMode = 'Table' | 'Board' | 'Calendar' | 'Gallery'
export type DatabaseViewPreference = { mode?: DatabaseMode; filter?: string; filterField?: string; sort?: { id: string; desc: boolean } }
export type Database = { columns: Property[]; rows: Entry[] }
export const backupIntervals = [
  { days: 1, label: 'Daily' },
  { days: 3, label: 'Every 3 days' },
  { days: 7, label: 'Every 7 days' },
] as const
export type BackupInterval = typeof backupIntervals[number]['days']
export type Workspace = {
  pages: Page[]
  sections: string[]
  theme: 'light' | 'dark'
  collapsed: string[]
  expanded: string[]
  sidebar: boolean
  current: string
  databases: Record<string, Database>
  databaseViews?: Record<string, DatabaseViewPreference>
  taskAlarms?: Record<string, TaskAlarm>
  automaticBackupDays?: BackupInterval
}
export type Revision = { id: number; changed: number; page: Page }
export function uid() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
export const dateKey = (date = new Date()) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}
export const p = (text = ''): JSONContent => ({ type: 'paragraph', attrs: { blockId: uid() }, ...(text ? { content: [{ type: 'text', text }] } : {}) })
export const heading = (text: string, level = 2): JSONContent => ({ ...p(text), type: 'heading', attrs: { level, blockId: uid() } })
export const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content: content.length ? content : [p()] })
export const taskList = (...text: string[]): JSONContent => ({
  type: 'taskList', attrs: { blockId: uid() },
  content: text.map((name, index) => ({ type: 'taskItem', attrs: { checked: index === 0 && text.length > 1 }, content: [p(name)] })),
})
export const newPage = (fields: Partial<Page> = {}): Page => ({
  id: uid(), parent: null, section: 'Private', title: 'Untitled', icon: 'file', cover: '', kind: 'note',
  favorite: false, removed: '', status: '', subject: '', tags: '', updated: Date.now(), content: doc(), ...fields,
})
export const starterDatabase = (): Database => ({
  columns: [
    { id: 'name', name: 'Name', width: 235, type: 'text' },
    { id: 'status', name: 'Status', width: 140, type: 'status' },
    { id: 'priority', name: 'Priority', width: 115, type: 'text' },
    { id: 'date', name: 'Date', width: 138, type: 'date' },
    { id: 'tags', name: 'Tags', width: 130, type: 'text' },
    { id: 'subject', name: 'Subject', width: 150, type: 'text' },
  ],
  rows: [],
})
export function subtree(pages: Page[], id: string): Set<string> {
  const found = new Set([id])
  let count = 0
  while (count !== found.size) {
    count = found.size
    for (const page of pages) if (page.parent && found.has(page.parent)) found.add(page.id)
  }
  return found
}
export function visible(page: Page, pages: Page[]): boolean {
  const seen = new Set<string>()
  let current: Page | undefined = page
  while (current) {
    if (current.removed || seen.has(current.id)) return false
    seen.add(current.id)
    const parent: string | null = current.parent
    current = parent ? pages.find(candidate => candidate.id === parent) : undefined
  }
  return true
}
export function textOf(node: JSONContent): string {
  if (node.type === 'hardBreak') return '\n'
  if (typeof node.text === 'string') return node.text
  const text = (node.content ?? []).map(textOf).join(node.type === 'paragraph' || node.type === 'heading' ? '' : ' ')
  const label = typeof node.attrs?.label === 'string' ? node.attrs.label : ''
  const source = node.attrs?.source
  const value = typeof source === 'string' && (node.type === 'equation' || /^https?:\/\//i.test(source)) ? source : ''
  return [label, value, text].filter(Boolean).join(' ')
}
export const pageLinkProtocols = ['redspace', 'eduspace']

export function pageLink(id: string, block?: string) {
  return `redspace://page/${id}${block ? '#' + block : ''}`
}

export function parsePageLink(href: string) {
  const match = href.match(/^(?:redspace|eduspace):\/\/page\/([^#\s/?]+)(?:#([^#\s]+))?$/i)
  return match ? { id: match[1], block: match[2] } : null
}

export function linksTo(node: JSONContent, id: string): boolean {
  return !!node.marks?.some(mark => mark.type === 'link' && parsePageLink(String(mark.attrs?.href ?? ''))?.id === id)
    || !!node.content?.some(child => linksTo(child, id))
}
export function journalDocument() {
  return doc(...['What I studied today', 'Topics completed', 'Time spent', 'Problems encountered', 'What I learned', 'Tomorrow’s goals'].flatMap(name => [heading(name), p()]))
}
export function initialWorkspace(): Workspace {
  const sample = (id: string, title: string, icon: string, fields: Partial<Page> = {}) => newPage({ id, title, icon, ...fields })
  const db = starterDatabase()
  db.rows = [
    { id: uid(), values: { name: 'Review process states', status: 'In progress', priority: 'High', date: dateKey(), tags: 'Revision', subject: 'Operating Systems' } },
    { id: uid(), values: { name: 'Draw a scheduling timeline', status: 'To do', priority: 'Medium', date: dateKey(), tags: 'Practice', subject: 'Operating Systems' } },
    { id: uid(), values: { name: 'Read the course overview', status: 'Done', priority: 'Low', date: dateKey(), tags: 'Reading', subject: 'Operating Systems' } },
  ]
  return {
    theme: 'dark', collapsed: [], expanded: ['programming'], sidebar: true, current: 'operating-systems', sections: ['Private', 'Learning', 'Tasks'],
    databases: { 'all-tasks': db },
    pages: [
      sample('personal', 'Personal Notes', 'note'),
      sample('materials', 'Study Materials', 'books'),
      sample('programming', 'Programming', 'code', { kind: 'folder' }),
      sample('operating-systems', 'Operating Systems', 'terminal', {
        parent: 'programming', cover: 'terrain', favorite: true, kind: 'subject',
        subject: 'Computer Science', tags: 'University, Revision', status: 'Learning',
        content: doc(
          heading('Process Management'),
          p('Process management is how an operating system runs, schedules, and coordinates programs. A process is a program in execution, together with the resources and state it needs to run.'),
          { type: 'callout', attrs: { blockId: uid() }, content: [{ type: 'paragraph', content: [
            { type: 'text', text: 'Key idea: ', marks: [{ type: 'bold' }] },
            { type: 'text', text: 'A program is passive. A process is the active instance of that program.' },
          ] }] },
          heading('Process States'),
          taskList('New — the process is being created.', 'Ready — waiting for a turn on the CPU.', 'Running — instructions are executing.', 'Waiting — paused until an event or I/O completes.', 'Terminated — execution has finished.'),
          p(),
        ),
      }),
      sample('javascript', 'JavaScript', 'code', { parent: 'programming' }),
      sample('mathematics', 'Mathematics', 'math'),
      sample('physics', 'Physics', 'atom'),
      sample('subjects', 'Subjects', 'graduation', { section: 'Learning', kind: 'folder' }),
      ...['Data Structures and Algorithms', 'Database Management Systems', 'Computer Networks', 'Mathematics', 'Physics'].map((title, index) => sample(`subject-${index}`, title, 'graduation', {
        section: 'Learning', parent: 'subjects', kind: 'subject', content: doc(heading('Notes'), p(), heading('Topics'), p(), heading('Resources'), p(), heading('Tasks'), p()),
      })),
      sample('courses', 'Courses', 'books', { section: 'Learning', kind: 'folder' }),
      sample('study-journal', 'Study Journal', 'journal', { section: 'Learning', kind: 'folder' }),
      sample('resources', 'Resources', 'link', { section: 'Learning', kind: 'resources' }),
      sample('all-tasks', 'All Tasks', 'tasks', { section: 'Tasks', kind: 'database' }),
      sample('today', 'Today', 'today', { section: 'Tasks', kind: 'database' }),
      sample('upcoming', 'Upcoming', 'calendar', { section: 'Tasks', kind: 'database' }),
    ],
  }
}
