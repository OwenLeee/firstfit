import { capture } from './capture.ts'
import { renderAll } from './render.ts'

const commands: Record<string, () => Promise<void>> = {
  capture,
  render: renderAll,
}

const name = process.argv[2] ?? ''
const command = commands[name]
if (!command) {
  console.error(`Unknown command "${name}". Available: ${Object.keys(commands).join(', ')}`)
  process.exit(2)
}
try {
  await command()
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}
