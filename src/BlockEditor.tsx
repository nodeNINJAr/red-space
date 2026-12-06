import type { Editor, JSONContent } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import StarterKit from '@tiptap/starter-kit'
import { Selection, TextSelection } from '@tiptap/pm/state'
import {
  ArrowDown, ArrowUp, Bold, ChevronRight, ChevronsUpDown, Code2, Columns2, Copy, FilePlus, GripVertical, Heading1, Heading2, Heading3,
  Image, Italic, Link, List, ListChecks, ListOrdered, Minus, NotebookPen, Paperclip, Pencil, Plus, Quote, Sigma, Table2, Trash2, Type, Video,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { customNodes, makeBlock } from './editor-nodes'
import { p, pageLink, pageLinkProtocols, parsePageLink, uid, type Page } from './model'
import { copyText, importAttachment, isDesktop, openExternal, pickAttachment } from './storage'

type Command = { type: string; name: string; desc: string; icon: LucideIcon; level?: number; terms?: string }
const commands: Command[] = [
  { type: 'paragraph', name: 'Text', desc: 'Start writing with plain text', icon: Type },
  { type: 'heading', level: 1, name: 'Heading 1', desc: 'A large section heading', icon: Heading1, terms: 'h1' },
  { type: 'heading', level: 2, name: 'Heading 2', desc: 'A medium section heading', icon: Heading2, terms: 'h2' },
  { type: 'heading', level: 3, name: 'Heading 3', desc: 'A small section heading', icon: Heading3, terms: 'h3' },
  { type: 'bulletList', name: 'Bulleted list', desc: 'An unordered list of items', icon: List, terms: 'bullet' },
  { type: 'orderedList', name: 'Numbered list', desc: 'An ordered list of items', icon: ListOrdered, terms: 'ordered' },
  { type: 'taskList', name: 'To-do list', desc: 'Track things to complete', icon: ListChecks, terms: 'todo task checklist' },
  { type: 'toggle', name: 'Toggle list', desc: 'Keep details in a collapsible block', icon: ChevronsUpDown },
  { type: 'blockquote', name: 'Quote', desc: 'Set a quotation apart', icon: Quote },
  { type: 'callout', name: 'Callout', desc: 'Highlight an important note', icon: NotebookPen },
  { type: 'codeBlock', name: 'Code', desc: 'Write a code snippet', icon: Code2 },
  { type: 'table', name: 'Table', desc: 'Arrange information in cells', icon: Table2 },
  { type: 'horizontalRule', name: 'Divider', desc: 'Separate sections with a line', icon: Minus },
  { type: 'equation', name: 'Equation', desc: 'Insert a mathematical expression', icon: Sigma, terms: 'math latex' },
  { type: 'columns', name: 'Columns', desc: 'Write in two side-by-side columns', icon: Columns2 },
  { type: 'image', name: 'Image', desc: 'Import a picture from this device', icon: Image },
  { type: 'video', name: 'Video embed', desc: 'Add a video link or YouTube embed', icon: Video },
  { type: 'attachment', name: 'File attachment', desc: 'Copy a file into this workspace', icon: Paperclip, terms: 'pdf document' },
  { type: 'bookmark', name: 'Bookmark', desc: 'Save a website or repository', icon: Link },
]
type Anchor = { id: string; at: number; y: number }
type Slash = { anchor: Anchor; query: string; x: number; y: number; replace: boolean }
type Ask = (title: string, initial?: string, placeholder?: string) => Promise<string | null>
type Props = {
  page: Page
  onChange: (content: JSONContent) => void
  onPickMoveDestination: () => Promise<Page | null>
  onMove: (destination: string, block: JSONContent, sourceDocument: JSONContent) => boolean
  onPickPage: () => Promise<Page | null>
  onNavigate: (id: string, block?: string) => void
  notify: (message: string) => void
  ask: Ask
  blockTarget?: string
  resetKey: number
  resourceTools?: boolean
}

const extensions = [StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, protocols: pageLinkProtocols } }), ...customNodes]

export function BlockEditor({ page, onChange, onMove, onPickMoveDestination, onPickPage, onNavigate, notify, ask, blockTarget, resetKey, resourceTools }: Props) {
  const [hover, setHover] = useState<Anchor | null>(null)
  const [slash, setSlash] = useState<Slash | null>(null)
  const [choice, setChoice] = useState(0)
  const [menu, setMenu] = useState<Anchor | null>(null)
  const [convert, setConvert] = useState(false)
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null)
  const surface = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const fileAction = useRef<{ target: Anchor; type: string; clear: boolean } | null>(null)
  const dismissed = useRef('')
  const slashQuery = useRef('')
  const keyHandler = useRef<(event: KeyboardEvent) => boolean>(() => false)
  const filtered = commands.filter(command => `${command.name} ${command.terms ?? ''}`.toLowerCase().includes(slash?.query.toLowerCase() ?? ''))

  function updateSlash(active: Editor) {
    const { $from, empty } = active.state.selection
    const match = empty && $from.depth === 1 && $from.parent.isTextblock ? $from.parent.textBetween(0, $from.parentOffset).match(/^\/([^/\n]{0,42})$/) : null
    if (!match || $from.parentOffset !== $from.parent.content.size) {
      dismissed.current = ''
      setSlash(previous => previous?.replace === false ? previous : null)
      return
    }
    const at = $from.before(1)
    if (dismissed.current === `${at}${match[0]}`) return
    const box = active.view.coordsAtPos($from.pos)
    if (slashQuery.current !== match[1]) setChoice(0)
    slashQuery.current = match[1]
    setSlash({ anchor: { id: $from.parent.attrs.blockId, at, y: 0 }, query: match[1], x: box.left, y: box.bottom + 8, replace: true })
  }

  const editor = useEditor({
    extensions, content: page.content, editorProps: {
      attributes: { class: 'writing', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Page content', spellcheck: 'true' },
      handleKeyDown: (_view, event) => keyHandler.current(event),
    },
    onUpdate: ({ editor: active }) => { onChange(active.getJSON()); updateSlash(active) },
    onSelectionUpdate: ({ editor: active }) => updateSlash(active),
  }, [page.id, resetKey])

  useEffect(() => {
    if (!blockTarget || !surface.current) return
    const node = surface.current.querySelector(`[data-block-id="${CSS.escape(blockTarget)}"]`)
    node?.scrollIntoView({ block: 'center' })
    node?.classList.add('linked-block')
    return () => node?.classList.remove('linked-block')
  }, [blockTarget, editor])

  useEffect(() => {
    if (slash) document.querySelector('.slash-menu .command-selected')?.scrollIntoView({ block: 'nearest' })
  }, [choice, slash])

  useEffect(() => {
    if (!menu && !slash) return
    const close = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.editor-popup, .block-controls, .writing, .insert-line')) {
        setMenu(null)
        setSlash(null)
      }
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menu, slash])

  function locate(target: Anchor) {
    if (!editor) return null
    let found: { position: number; node: typeof editor.state.doc } | null = null
    editor.state.doc.forEach((node, position) => {
      if (target.id ? target.id === node.attrs.blockId : target.at === position) found = { position, node }
    })
    return found as { position: number; node: typeof editor.state.doc } | null
  }
  function fromElement(raw: EventTarget | null): Anchor | null {
    const element = raw instanceof Element ? raw.closest('[data-block-id]') : null
    if (!element || !editor || !surface.current) return null
    let top: Element | null = element
    while (top && top.parentElement !== editor.view.dom) top = top.parentElement
    if (!top) return null
    const index = Array.from(editor.view.dom.children).indexOf(top)
    let at = 0
    for (let i = 0; i < index; i++) at += editor.state.doc.child(i).nodeSize
    return { id: top.getAttribute('data-block-id') || '', at, y: top.getBoundingClientRect().top - surface.current.getBoundingClientRect().top }
  }
  function replace(target: Anchor, data: JSONContent, insert = false) {
    const block = locate(target)
    if (!editor || !block) return
    const node = editor.schema.nodeFromJSON(data)
    const position = block.position + (insert ? block.node.nodeSize : 0)
    const transaction = editor.state.tr.replaceWith(position, insert ? position : block.position + block.node.nodeSize, node)
    if (node.isAtom && !node.isText) {
      const after = position + node.nodeSize
      if (after === transaction.doc.content.size) transaction.insert(after, editor.schema.nodes.paragraph.create({ blockId: uid() }))
      transaction.setSelection(Selection.near(transaction.doc.resolve(after), 1))
    } else {
      transaction.setSelection(TextSelection.near(transaction.doc.resolve(position + 1)))
    }
    editor.view.dispatch(transaction.scrollIntoView())
    editor.view.focus()
  }
  async function run(command: Command, target: Anchor, clear: boolean, insert = false) {
    const block = locate(target)
    if (!block) return
    setSlash(null)
    setMenu(null)
    setHover(null)
    const blockId = insert ? uid() : block.node.attrs.blockId ?? uid()
    if (command.type === 'image' || command.type === 'attachment') {
      if (isDesktop) {
        try {
          const asset = await pickAttachment(command.type === 'image')
          if (asset) replace(target, { type: command.type, attrs: { blockId, ...asset } }, insert)
        } catch (error) { notify(String(error)) }
        return
      }
      fileAction.current = { target, type: command.type, clear: insert }
      const attachmentPicker = file.current
      if (attachmentPicker) {
        attachmentPicker.accept = command.type === 'image' ? 'image/*' : ''
        attachmentPicker.click()
      }
      return
    }
    if (['bookmark', 'video', 'equation'].includes(command.type)) {
      const name = command.name
      const source = await ask(name, '', command.type === 'equation' ? 'e.g. E = mc^2' : 'https://')
      if (!source?.trim()) return
      const value = source.trim()
      const equation = command.type === 'equation'
      if (!equation && !/^https?:\/\/[^\s]+$/i.test(value)) { notify('Enter a valid HTTP or HTTPS address'); return }
      const label = equation ? '' : await ask(`${name} label`, '', 'Optional display name')
      replace(target, { type: command.type, attrs: { blockId, source: value, label: label?.trim() || value } }, insert)
      return
    }
    replace(target, makeBlock(command.type, clear || insert ? { ...p(), attrs: { blockId } } : block.node.toJSON(), command.level), insert)
  }
  async function insertLink(internal = false) {
    if (!editor) return
    const { from, to } = editor.state.selection
    if (internal) {
      const target = await onPickPage()
      if (!target) return
      const href = pageLink(target.id)
      if (from === to) editor.chain().focus().insertContent({ type: 'text', text: target.title, marks: [{ type: 'link', attrs: { href } }] }).run()
      else editor.chain().focus().setTextSelection({ from, to }).setLink({ href }).run()
    } else {
      const value = await ask('Insert link', editor.getAttributes('link').href || '', 'https://')
      if (value === null) return
      if (!value.trim()) { editor.chain().focus().unsetLink().run(); return }
      if (!/^https?:\/\/[^\s]+$/i.test(value.trim())) { notify('Enter a valid HTTP or HTTPS address'); return }
      if (from === to) editor.chain().focus().insertContent({ type: 'text', text: value.trim(), marks: [{ type: 'link', attrs: { href: value.trim() } }] }).run()
      else editor.chain().focus().setTextSelection({ from, to }).setLink({ href: value.trim() }).run()
    }
  }
  function remove(target: Anchor) {
    const block = locate(target)
    if (!editor || !block) return
    const transaction = editor.state.tr.delete(block.position, block.position + block.node.nodeSize)
    editor.view.dispatch(transaction)
    setHover(null)
    setMenu(null)
  }
  async function moveToPage(target: Anchor) {
    setMenu(null)
    const destination = await onPickMoveDestination()
    const block = locate(target)
    if (!destination || !block || !editor || editor.isDestroyed) return
    const transaction = editor.state.tr.delete(block.position, block.position + block.node.nodeSize)
    transaction.doc.forEach((node, position) => {
      if (!node.attrs.blockId) transaction.setNodeMarkup(position, undefined, { ...node.attrs, blockId: uid() })
    })
    if (!onMove(destination.id, block.node.toJSON(), transaction.doc.toJSON())) return
    editor.view.dispatch(transaction.setMeta('preventUpdate', true).setMeta('addToHistory', false))
    setHover(null)
  }
  function reorder(source: Anchor, target: Anchor, after: boolean) {
    const first = locate(source)
    const second = locate(target)
    if (!editor || !first || !second || first.position === second.position) return
    const destination = second.position + (after ? second.node.nodeSize : 0)
    const transaction = editor.state.tr.delete(first.position, first.position + first.node.nodeSize)
    transaction.insert(transaction.mapping.map(destination), first.node)
    editor.view.dispatch(transaction)
    setMenu(null)
    setHover(null)
  }
  function shift(target: Anchor, difference: number) {
    if (!editor) return
    const list: Anchor[] = []
    editor.state.doc.forEach((node, at) => list.push({ id: node.attrs.blockId || '', at, y: 0 }))
    const at = list.findIndex(item => item.at === locate(target)?.position)
    if (list[at + difference]) reorder(target, list[at + difference], difference > 0)
  }
  function appendToTable(target: Anchor, direction: 'row' | 'column') {
    const block = locate(target)
    if (!block || block.node.type.name !== 'table') return
    const table = block.node.toJSON() as JSONContent
    const rows = table.content ?? []
    const emptyCell = () => ({ type: 'tableCell', content: [p()] })
    if (direction === 'row') rows.push({ type: 'tableRow', content: Array.from({ length: rows[0]?.content?.length ?? 1 }, emptyCell) })
    else for (const row of rows) row.content = [...(row.content ?? []), emptyCell()]
    setMenu(null)
    replace(target, table)
  }
  async function editBlock(target: Anchor) {
    const block = locate(target)
    if (!block || !editor) return
    const data = block.node.toJSON() as JSONContent
    const type = block.node.type.name
    setMenu(null)
    const field = type === 'equation' ? 'source' : 'label'
    const value = await ask(type === 'equation' ? 'Edit equation' : type === 'toggle' ? 'Toggle title' : 'Resource label', block.node.attrs[field], '')
    if (value?.trim()) replace(target, { ...data, attrs: { ...data.attrs, [field]: value.trim() } })
  }
  function atEnd() {
    const last = editor?.state.doc.lastChild
    if (!last || !editor) return null
    return { target: { id: last.attrs.blockId || '', at: editor.state.doc.content.size - last.nodeSize, y: 0 }, empty: last.type.name === 'paragraph' && !last.content.size }
  }
  function openInsert(target: Anchor, element: HTMLElement, replaceCurrent: boolean) {
    const box = element.getBoundingClientRect()
    setChoice(0)
    setMenu(null)
    setSlash({ anchor: target, query: '', x: box.left, y: box.bottom + 7, replace: replaceCurrent })
    editor?.view.focus()
  }
  keyHandler.current = event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { void insertLink(event.shiftKey); return true }
    if (menu && event.key === 'Escape') { setMenu(null); return true }
    if (event.key === 'Tab' && !slash && editor) {
      const { $from } = editor.state.selection
      let depth = $from.depth
      while (depth > 0 && $from.node(depth).type.name !== 'table') depth--
      if (depth > 0) {
        const table = $from.node(depth)
        const cells: number[] = []
        table.descendants((node, position) => {
          if (node.type.name === 'tableCell') {
            cells.push($from.start(depth) + position + 2)
            return false
          }
          return true
        })
        const current = cells.filter(position => position <= $from.pos).length - 1
        const next = cells[current + (event.shiftKey ? -1 : 1)]
        if (next !== undefined) editor.chain().setTextSelection(next).scrollIntoView().run()
        else {
          const end = event.shiftKey ? $from.before(depth) : $from.after(depth)
          const transaction = editor.state.tr
          if (end === (event.shiftKey ? 0 : transaction.doc.content.size)) transaction.insert(end, editor.schema.nodes.paragraph.create({ blockId: uid() }))
          transaction.setSelection(Selection.near(transaction.doc.resolve(end), event.shiftKey ? -1 : 1))
          editor.view.dispatch(transaction.scrollIntoView())
        }
        return true
      }
    }
    if (!slash) return false
    if (event.key === 'Escape') {
      dismissed.current = `${slash.anchor.at}/${slash.query}`
      setSlash(null)
      return true
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      setChoice(value => filtered.length ? (value + (event.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length : 0)
      return true
    }
    if (event.key === 'Enter' && filtered[choice]) { void run(filtered[choice], slash.anchor, slash.replace, !slash.replace); return true }
    return false
  }
  if (!editor) return null
  const current = menu ?? hover
  return <div className="editor-surface" ref={surface} onMouseMove={event => {
    if (menu || (event.target as Element).closest('.editor-popup, .block-controls')) return
    setHover(fromElement(event.target))
  }} onMouseLeave={() => { if (!menu) setHover(null) }}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('application/x-eduspace-block')) return
      const anchor = fromElement(event.target)
      if (!anchor) return
      event.preventDefault()
      const top = surface.current!.getBoundingClientRect().top + anchor.y
      const block = Array.from(editor.view.dom.children).find(child => child.getAttribute('data-block-id') === anchor.id)
      setDrop({ id: anchor.id, after: event.clientY > top + (block?.getBoundingClientRect().height ?? 20) / 2 })
    }} onDrop={event => {
      const source = event.dataTransfer.getData('application/x-eduspace-block')
      if (!source) return
      const target = fromElement(event.target)
      if (target) { event.preventDefault(); reorder({ id: source, y: 0, at: 0 }, target, !!drop?.after) }
      setDrop(null)
    }}
    onClick={event => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]')
      if (!link || link.closest('.media-block')) return
      const href = link.getAttribute('href') || ''
      const page = parsePageLink(href)
      if (page) {
        event.preventDefault()
        onNavigate(page.id, page.block)
      } else if ((event.ctrlKey || event.metaKey) && /^https?:/i.test(href)) {
        event.preventDefault()
        void openExternal(href).catch(error => notify(String(error)))
      }
    }}>
    {resourceTools && <div className="page-tools resource-tools">
      <button className="button button-outline" onClick={() => {
        const final = atEnd()
        const command = commands.find(item => item.type === 'attachment')
        if (command && final) void run(command, final.target, final.empty, !final.empty)
      }}><Paperclip size={15} /> Import file</button>
      <button className="button button-outline" onClick={() => {
        const final = atEnd()
        const command = commands.find(item => item.type === 'bookmark')
        if (final && command) void run(command, final.target, final.empty, !final.empty)
      }}><Link size={15} /> Save a link</button>
    </div>}
    <EditorContent editor={editor} />
    <BubbleMenu editor={editor} options={{ placement: 'top', offset: 8 }} className="format-menu">
      <button title="Bold" onClick={() => editor.chain().focus().toggleBold().run()}><Bold /></button>
      <button title="Italic" onClick={() => editor.chain().focus().toggleItalic().run()}><Italic /></button>
      <button title="Inline code" onClick={() => editor.chain().focus().toggleCode().run()}><Code2 /></button>
      <button title="Insert link" onClick={() => void insertLink()}><Link /></button>
      <button title="Link to a page" onClick={() => void insertLink(true)}><FilePlus /></button>
    </BubbleMenu>
    {current && <div className="block-controls" style={{ top: current.y }} onMouseDown={event => event.preventDefault()}>
      <button aria-label="Insert block" title="Insert block" onClick={event => openInsert(current, event.currentTarget, false)}><Plus size={15} /></button>
      <button aria-label="Block actions" title="Block actions" draggable onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-eduspace-block', current.id); setMenu(null) }} onDragEnd={() => setDrop(null)}
        onClick={() => { setConvert(false); setSlash(null); setMenu(menu ? null : current) }}><GripVertical size={15} /></button>
    </div>}
    {drop && (() => {
      const element = Array.from(editor.view.dom.children).find(child => child.getAttribute('data-block-id') === drop.id)
      const rectangle = element?.getBoundingClientRect()
      return rectangle ? <div className="block-drop" style={{ top: (drop.after ? rectangle.bottom : rectangle.top) - (surface.current?.getBoundingClientRect().top ?? 0) }} /> : null
    })()}
    {menu && <div className="editor-popup block-menu" style={{ top: menu.y + 30 }}>
      {convert ? commands.map(command => <button key={command.name} onClick={() => void run(command, menu, false)}><command.icon />{command.name}</button>) : <>
        {['toggle', 'equation', 'image', 'bookmark', 'video', 'attachment'].includes(locate(menu)?.node.type.name ?? '') &&
          <button onClick={() => void editBlock(menu)}><Pencil /> Edit block</button>}
        {locate(menu)?.node.type.name === 'table' && <>
          <button onClick={() => appendToTable(menu, 'row')}><Plus /> Add table row</button>
          <button onClick={() => appendToTable(menu, 'column')}><Columns2 /> Add table column</button>
        </>}
        <button onClick={() => setConvert(true)}><Type /> Turn into <ChevronRight className="menu-end" /></button>
        <button onClick={() => { const block = locate(menu); if (block) replace(menu, { ...block.node.toJSON(), attrs: { ...block.node.attrs, blockId: uid() } }, true); setMenu(null) }}><Copy /> Duplicate</button>
        <button onClick={() => { void copyText(pageLink(page.id, menu.id)).then(() => notify('Block link copied')).catch(() => notify('Clipboard unavailable')); setMenu(null) }}><Link /> Copy block link</button>
        <button onClick={() => void moveToPage(menu)}><FilePlus /> Move to page</button>
        <button onClick={() => shift(menu, -1)}><ArrowUp /> Move up</button>
        <button onClick={() => shift(menu, 1)}><ArrowDown /> Move down</button>
        <button className="danger" onClick={() => remove(menu)}><Trash2 /> Delete block</button>
      </>}
    </div>}
    {slash && <div className="editor-popup slash-menu" role="listbox" aria-label="Insert block" style={{ left: Math.max(8, Math.min(slash.x, innerWidth - 321)), top: Math.max(10, Math.min(slash.y, innerHeight - 320)) }}>
      <div className="menu-caption">Insert a block</div>
      {filtered.map((command, index) => <button key={command.name} role="option" aria-selected={index === choice} className={index === choice ? 'command-selected' : ''} onMouseEnter={() => setChoice(index)} onMouseDown={event => event.preventDefault()} onClick={() => void run(command, slash.anchor, slash.replace, !slash.replace)}>
        <span className="command-icon"><command.icon /></span><span><strong>{command.name}</strong><small>{command.desc}</small></span>
      </button>)}
      {filtered.length === 0 && <div className="menu-caption">No matching blocks</div>}
    </div>}
    <button className="insert-line" onClick={event => {
      const final = atEnd()
      if (final) openInsert(final.target, event.currentTarget, final.empty)
    }}><Plus size={15} /> Add a block <kbd>/</kbd></button>
    <input hidden ref={file} type="file" onChange={event => {
      const attachment = event.target.files?.[0]
      const action = fileAction.current
      event.target.value = ''
      if (!attachment || !action) return
      if (action.type === 'image' && !attachment.type.startsWith('image/')) { notify('Choose an image file'); return }
      void importAttachment(attachment).then(source => {
        const block = locate(action.target)
        const blockId = action.clear ? uid() : block?.node.attrs.blockId ?? uid()
        replace(action.target, { type: action.type, attrs: { source, label: attachment.name, blockId } }, action.clear)
      }).catch(error => notify(String(error)))
    }} />
  </div>
}
