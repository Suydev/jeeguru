import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const rel = specifier.slice(2)
    const file = rel.endsWith('.ts') || rel.endsWith('.tsx') ? rel : `${rel}.ts`
    return { url: `file://${path.join(SRC, file)}`, shortCircuit: true }
  }
  try {
    return await nextResolve(specifier, context)
  } catch (err) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z]+$/i.test(specifier)
    ) {
      return await nextResolve(`${specifier}.ts`, context)
    }
    throw err
  }
}
