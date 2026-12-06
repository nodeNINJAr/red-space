import { initialWorkspace, textOf, type Page, type Revision, type Workspace } from './model'

type Desktop = { core: { invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T>; convertFileSrc: (path: string) => string }; event: { listen: (event: string, callback: (event: { payload: string }) => void) => Promise<() => void> } }
const tauri = (window as Window & { __TAURI__?: Desktop }).__TAURI__
export const isDesktop = !!tauri
const key = 'eduspace.workspace.v1'
const historyKey = 'eduspace.history.v1'

export async function loadWorkspace(): Promise<Workspace> {
  const saved = tauri ? await tauri.core.invoke<Workspace | null>('load_workspace') : JSON.parse(localStorage.getItem(key) || 'null') as Workspace | null
  if (saved) return saved
  const workspace = initialWorkspace()
  await saveWorkspace(workspace)
  return workspace
}

function searchableContent(page: Page, workspace: Workspace) {
  const rows = workspace.databases[page.id]?.rows ?? []
  return [textOf(page.content), ...rows.map(row => Object.values(row.values).join(' '))].join(' ')
}
export async function saveWorkspace(workspace: Workspace): Promise<void> {
  const index = Object.fromEntries(workspace.pages.map(page => [page.id, searchableContent(page, workspace)]))
  if (tauri) return tauri.core.invoke('save_workspace', { workspace, index })
  const previous = JSON.parse(localStorage.getItem(key) || 'null') as Workspace | null
  const history = JSON.parse(localStorage.getItem(historyKey) || '{}') as Record<string, Revision[]>
  if (previous) for (const page of workspace.pages) {
    const old = previous.pages.find(item => item.id === page.id)
    if (!old || (old.title === page.title && JSON.stringify(old.content) === JSON.stringify(page.content))) continue
    const revisions = history[page.id] ?? []
    const last = revisions[0]
    if (!last || Date.now() - last.changed > 60000) history[page.id] = [{ id: Date.now(), changed: Date.now(), page: old }, ...revisions].slice(0, 25)
  }
  localStorage.setItem(key, JSON.stringify(workspace))
  localStorage.setItem(historyKey, JSON.stringify(history))
}

export async function searchPages(query: string, workspace: Workspace): Promise<string[]> {
  if (tauri && query.trim()) return tauri.core.invoke('search_pages', { query })
  const terms = query.toLowerCase().trim().split(/\s+/)
  return workspace.pages.filter(page => terms.every(term => `${page.title} ${page.subject} ${page.tags} ${searchableContent(page, workspace)}`.toLowerCase().includes(term))).map(page => page.id)
}

export async function getHistory(id: string): Promise<Revision[]> {
  if (tauri) return tauri.core.invoke('page_history', { id })
  return (JSON.parse(localStorage.getItem(historyKey) || '{}') as Record<string, Revision[]>)[id] ?? []
}

export async function importAttachment(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(file)
  })
}
export function pickAttachment(imageOnly: boolean) {
  return tauri?.core.invoke<{ source: string; label: string } | null>('pick_attachment', { imageOnly })
}
export const assetSource = (value: string) => {
  if (value === 'terrain') return '/terrain.webp'
  if (value.startsWith('attachment:')) return ''
  return value.startsWith('data:') || value.startsWith('blob:') || /^https?:\/\//i.test(value) ? value : ''
}
export async function resolveAsset(value: string): Promise<string> {
  if (tauri && value.startsWith('attachment:')) return tauri.core.convertFileSrc(await tauri.core.invoke('attachment_path', { attachment: value.slice(11) }))
  return assetSource(value)
}

export async function openExternal(url: string) {
  if (tauri) return tauri.core.invoke<void>('open_external', { url })
  window.open(url, '_blank', 'noopener,noreferrer')
}
export function openAttachment(value: string) {
  return tauri?.core.invoke<void>('open_attachment', { attachment: value.slice(11) })
}
export async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return } catch { /* Try the legacy webview clipboard API. */ }
  }
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const line = document.createElement('textarea')
  line.value = text
  line.style.cssText = 'position:fixed;left:-10000px;top:0;'
  document.body.append(line)
  line.select()
  const copied = document.execCommand('copy')
  line.remove()
  previous?.focus()
  if (!copied) throw new Error('Clipboard unavailable')
}
export function finishClose() {
  return tauri?.core.invoke<void>('finish_close')
}
export async function exportMarkdown(page: Page) {
  const name = (page.title || 'Untitled').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') + '.md'
  if (tauri) return tauri.core.invoke<boolean>('export_markdown', { name, text: markdown(page) })
  download(name, markdown(page))
  return true
}

export function saveBackup(): Promise<string | undefined> {
  return tauri ? tauri.core.invoke<string | undefined>('backup_workspace') : Promise.resolve(undefined)
}
export function restoreBackup(): Promise<Workspace | null> {
  return tauri ? tauri.core.invoke<Workspace | null>('restore_workspace') : Promise.resolve(null)
}
export function listenDesktop(callback: (action: string) => void) {
  return tauri?.event.listen('workspace-action', event => callback(event.payload))
}
export function markdown(page: Page) {
  function render(node: Page['content'], index = 0): string {
    const children = (join = '') => (node.content ?? []).map(render).join(join)
    switch (node.type) {
      case 'text': return (node.marks ?? []).reduce((text, mark) => mark.type === 'bold' ? `**${text}**` : mark.type === 'italic' ? `*${text}*` : mark.type === 'code' ? `\`${text}\`` : mark.type === 'link' ? `[${text}](${mark.attrs?.href})` : text, node.text ?? '')
      case 'heading': return `${'#'.repeat(Number(node.attrs?.level ?? 2) + 1)} ${children()}`
      case 'horizontalRule': return '---'
      case 'codeBlock': return '\x60\x60\x60\n' + children() + '\n\x60\x60\x60'
      case 'blockquote': case 'callout': return children('\n').split('\n').map(line => '> ' + line).join('\n')
      case 'image': return `![${node.attrs?.label ?? 'Image'}](${node.attrs?.source ?? ''})`
      case 'attachment': case 'bookmark': case 'video': return `[${node.attrs?.label || node.type}](${node.attrs?.source ?? ''})`
      case 'equation': return '$$' + (node.attrs?.source ?? '') + '$$'
      case 'bulletList': return (node.content ?? []).map(item => '- ' + render(item)).join('\n')
      case 'orderedList': return (node.content ?? []).map((item, i) => `${i + (node.attrs?.start ?? 1)}. ${render(item)}`).join('\n')
      case 'taskItem': return `- [${node.attrs?.checked ? 'x' : ' '}] ${children(' ')}`
      case 'taskList': return children('\n')
      case 'hardBreak': return '  \n'
      case 'toggle': return [`**${node.attrs?.label || 'Details'}**`, children('\n')].join('\n\n')
      case 'columns': return children('\n\n')
      case 'table': {
        const [first, ...rest] = node.content ?? []
        const divide = first?.content?.map(() => '---').join(' | ')
        return first ? [render(first), `| ${divide} |`, ...rest.map(row => render(row))].join('\n') : ''
      }
      case 'tableRow': return `| ${(node.content ?? []).map(cell => render(cell).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`
      default: return children(node.type === 'doc' ? '\n\n' : index ? ' ' : '')
    }
  }
  return `# ${page.title}\n\n${render(page.content)}\n`
}
export function download(name: string, value: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([value], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
