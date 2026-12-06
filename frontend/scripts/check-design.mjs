#!/usr/bin/env node
/**
 * Fails when source files use the old template styling instead of the design
 * tokens in tailwind.config.js and src/index.css. Run: npm run check:design
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

const RULES = [
  {
    re: /\b(?:bg|text|border|ring|from|to|via|fill|stroke|divide|outline)-(?:gray|slate|zinc|neutral|stone|blue|indigo|sky|cyan|teal|emerald|green|lime|yellow|amber|orange|red|rose|pink|purple|violet|fuchsia)-\d{2,3}\b/g,
    why: 'use a token (canvas, surface, ink, muted, line, brand, danger, warn, ok)',
  },
  { re: /\bbg-white\b|\bbg-black\b(?!\/)/g, why: 'use bg-surface or bg-canvas' },
  { re: /\bbg-gradient-to-\w+/g, why: 'no gradients' },
  { re: /\bbackdrop-blur-(?:md|lg|xl)\b/g, why: 'no glass effects' },
  { re: /\bshadow-(?:md|xl|2xl)\b/g, why: 'shadows only on menus and dialogs (shadow-lg)' },
  { re: /\bdark:[\w-]+/g, why: 'tokens already switch with the theme; drop dark: variants' },
]

const ALLOW = new Set([])

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : /\.(tsx?|css)$/.test(name) ? [path] : []
  })
}

let count = 0
for (const file of walk(ROOT)) {
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  if (ALLOW.has(rel)) continue
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, i) => {
    for (const { re, why } of RULES) {
      for (const m of line.matchAll(re)) {
        count += 1
        console.log(`src/${rel}:${i + 1}  ${m[0]}  (${why})`)
      }
    }
  })
}

if (count > 0) {
  console.error(`\n${count} legacy style class${count === 1 ? '' : 'es'} found.`)
  process.exit(1)
}
console.log('No legacy style classes found.')
