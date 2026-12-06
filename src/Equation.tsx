import { createElement, type ReactElement } from 'react'

const symbols: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', phi: 'φ',
  omega: 'ω', Delta: 'Δ', Pi: 'Π', Sigma: 'Σ', times: '×', cdot: '·', pm: '±', leq: '≤', geq: '≥', neq: '≠', approx: '≈',
  infty: '∞', sum: '∑', int: '∫', to: '→', partial: '∂', in: '∈', cup: '∪', cap: '∩',
}

type MathNode = { tag: string; children: (MathNode | string)[] }
const mathNode = (tag: string, ...children: MathNode['children']): MathNode => ({ tag, children })

function parseMath(source: string) {
  const tokens = source.match(/\\[A-Za-z]+|\d+(?:\.\d+)?|[^\s]/gu) ?? []
  let index = 0
  if (tokens.length > 400) return mathNode('mtext', source)

  function group(depth: number): MathNode {
    if (depth > 25) throw new Error('Expression is too deeply nested')
    const token = tokens[index++]
    if (!token) return mathNode('mrow')
    if (token === '{') {
      const children = expression(depth + 1)
      if (tokens[index] === '}') index++
      return mathNode('mrow', ...children)
    }
    if (token === '\\frac') return mathNode('mfrac', group(depth + 1), group(depth + 1))
    if (token === '\\sqrt') return mathNode('msqrt', group(depth + 1))
    if (/^\d/.test(token)) return mathNode('mn', token)
    if (/^\p{L}$/u.test(token)) return mathNode('mi', token)
    if (token.startsWith('\\')) {
      const symbol = symbols[token.slice(1)]
      return symbol ? mathNode(/^\p{L}$/u.test(symbol) ? 'mi' : 'mo', symbol) : mathNode('mtext', token)
    }
    return mathNode('mo', token === '-' ? '−' : token)
  }
  function expression(depth: number) {
    const output: MathNode[] = []
    while (index < tokens.length && tokens[index] !== '}') {
      const base = group(depth)
      let above: MathNode | undefined
      let below: MathNode | undefined
      while (tokens[index] === '^' || tokens[index] === '_') {
        const operator = tokens[index++]
        if (operator === '^') above = group(depth + 1)
        else below = group(depth + 1)
      }
      output.push(above && below ? mathNode('msubsup', base, below, above) : above ? mathNode('msup', base, above) : below ? mathNode('msub', base, below) : base)
    }
    return output
  }
  try {
    const result = expression(0)
    return index === tokens.length ? mathNode('mrow', ...result) : mathNode('mtext', source)
  } catch { return mathNode('mtext', source) }
}

export function Equation({ source }: { source: string }) {
  function render(node: MathNode, key: number): ReactElement {
    return createElement(node.tag, { key }, ...node.children.map((child, index) => typeof child === 'string' ? child : render(child, index)))
  }
  return <div className="equation">{createElement('math', { xmlns: 'http://www.w3.org/1998/Math/MathML', 'aria-label': source, display: 'block' }, render(parseMath(source), 0))}</div>
}
