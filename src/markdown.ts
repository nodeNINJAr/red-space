import type { JSONContent } from '@tiptap/core'
import { doc, p, uid } from './model'

const headingPattern = /^(#{1,6})\s+(.+)$/
const listPattern = /^\s*(?:([-+*])|(\d+)\.)\s+(?:\[( |x|X)\]\s+)?(.*)$/
const tableSeparator = /^\|?\s*:?[-]{3,}:?\s*(?:\|\s*:?[-]{3,}:?\s*)+\|?$/

function inline(value: string) {
  const parts: JSONContent[] = []
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(((?:https?:\/\/|(?:redspace|eduspace):\/\/page\/)[^\s)]+)\)/g
  let cursor = 0
  for (const match of value.matchAll(pattern)) {
    const offset = match.index ?? 0
    if (offset > cursor) parts.push({ type: 'text', text: value.slice(cursor, offset) })
    const mark = match[1] ? { type: 'code' } : match[2] ? { type: 'bold' } : match[3] ? { type: 'italic' } : { type: 'link', attrs: { href: match[5] } }
    parts.push({ type: 'text', text: match[1] ?? match[2] ?? match[3] ?? match[4], marks: [mark] })
    cursor = offset + match[0].length
  }
  if (cursor < value.length) parts.push({ type: 'text', text: value.slice(cursor) })
  return parts
}

function paragraph(value: string): JSONContent {
  return { ...p(), content: inline(value) }
}
function tableCells(line: string) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map(text => text.trim())
}

export function importMarkdown(raw: string) {
  const lines = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const title = lines[0]?.match(/^#\s+(.+)$/)?.[1]
  if (title) lines.shift()
  const blocks: JSONContent[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index++]
    if (!line.trim()) continue
    const fence = line.match(/^\s*(`{3,})([^\s`]*)/)
    const heading = line.match(headingPattern)
    const list = line.match(listPattern)
    const quote = line.match(/^>\s?(.*)$/)
    if (fence) {
      const source: string[] = []
      while (index < lines.length && lines[index].trim() !== fence[1]) source.push(lines[index++])
      if (index < lines.length) index++
      blocks.push({ type: 'codeBlock', attrs: { blockId: uid(), language: fence[2] || null }, content: source.length ? [{ type: 'text', text: source.join('\n') }] : [] })
    } else if (heading) {
      const level = Math.max(1, Math.min(3, heading[1].length - (title ? 1 : 0)))
      blocks.push({ ...paragraph(heading[2]), type: 'heading', attrs: { blockId: uid(), level } })
    } else if (/^\s*---+\s*$/.test(line)) {
      blocks.push({ type: 'horizontalRule', attrs: { blockId: uid() } })
    } else if (list) {
      const kind = (item: RegExpMatchArray) => item[3] !== undefined ? 'taskList' : item[2] ? 'orderedList' : 'bulletList'
      const type = kind(list)
      const items = [list]
      while (index < lines.length) {
        const next = lines[index].match(listPattern)
        if (!next || kind(next) !== type) break
        items.push(next)
        index++
      }
      blocks.push({
        type, attrs: { blockId: uid(), ...(type === 'orderedList' ? { start: Number(list[2]) } : {}) },
        content: items.map(item => ({
          type: type === 'taskList' ? 'taskItem' : 'listItem',
          ...(type === 'taskList' ? { attrs: { checked: item[3].toLowerCase() === 'x' } } : {}),
          content: [paragraph(item[4])],
        })),
      })
    } else if (quote) {
      const quoteLines = [quote[1]]
      while (index < lines.length && /^>/.test(lines[index])) quoteLines.push(lines[index++].replace(/^>\s?/, ''))
      blocks.push({ type: 'blockquote', attrs: { blockId: uid() }, content: quoteLines.map(paragraph) })
    } else if (line.includes('|') && tableSeparator.test(lines[index] ?? '')) {
      const records = [tableCells(line)]
      index++
      while (index < lines.length && lines[index].includes('|')) records.push(tableCells(lines[index++]))
      const width = Math.max(...records.map(cells => cells.length))
      blocks.push({ type: 'table', attrs: { blockId: uid() }, content: records.map(cells => ({
        type: 'tableRow', content: Array.from({ length: width }, (_, column) => ({
          type: 'tableCell', content: [paragraph(cells[column] ?? '')],
        })),
      })) })
    } else {
      blocks.push(paragraph(line))
    }
  }
  return { title, content: doc(...blocks) }
}
