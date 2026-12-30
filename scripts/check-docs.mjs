import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ignoredDirs = new Set(['.git', 'dist', 'node_modules'])
const errors = []

function walk(dir) {
  const files = []

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)

    if (entry.isDirectory()) {
      if (!ignoredDirs.has(entry.name)) files.push(...walk(fullPath))
    } else if (entry.isFile()) {
      files.push(fullPath)
    }
  }

  return files
}

const markdownFiles = walk(root).filter((file) => extname(file) === '.md')
const codeBlockPattern = /```[\s\S]*?```/g
const linkPattern = /!?\[[^\]]*\]\(([^)]+)\)/g

for (const file of markdownFiles) {
  const text = readFileSync(file, 'utf8').replace(codeBlockPattern, '')

  for (const match of text.matchAll(linkPattern)) {
    let target = match[1].trim()
    if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1)
    if (!target || target.startsWith('#') || /^(https?:|mailto:)/i.test(target)) continue

    const pathPart = target.split('#')[0].split('?')[0]
    if (!pathPart) continue

    let decoded = pathPart
    try {
      decoded = decodeURIComponent(pathPart)
    } catch {
      // Keep the raw path when percent-decoding fails; existence check still applies.
    }

    const resolved = resolve(dirname(file), decoded)
    if (!existsSync(resolved)) {
      errors.push(`${relative(root, file)} -> ${target} (missing link target)`)
    }
  }
}

const srcModules = readdirSync(join(root, 'src'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
const techDir = join(root, 'docs', 'tech')
const techDocs = existsSync(techDir)
  ? readdirSync(techDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name.slice(0, -'.md'.length))
      .sort()
  : []

for (const mod of srcModules) {
  if (!techDocs.includes(mod)) errors.push(`src/${mod}/ has no docs/tech/${mod}.md`)
}
for (const doc of techDocs) {
  if (!srcModules.includes(doc)) errors.push(`docs/tech/${doc}.md has no src/${doc}/`)
}

if (errors.length > 0) {
  console.error(`Documentation check failed (${errors.length} issue${errors.length === 1 ? '' : 's'}):`)
  for (const error of errors) console.error(`- ${error}`)
  process.exit(1)
}

console.log(
  `Documentation check passed: ${markdownFiles.length} Markdown files, ${srcModules.length} module mappings.`,
)
