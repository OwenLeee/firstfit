import { capture } from './capture.ts'
import { buildGif } from './gif.ts'
import { OUT_DIR, PUBLISH_DIR } from './paths.ts'
import { publish } from './publish.ts'
import { renderAll } from './render.ts'

const commands: Record<string, () => Promise<void>> = {
  capture,
  render: renderAll,
  gif: buildGif,
  // capture starts with the preflight checks, so a refused run changes nothing.
  all: async () => {
    await capture()
    await renderAll()
    await buildGif()
    await publish(OUT_DIR, PUBLISH_DIR)
    console.log(`Published to ${PUBLISH_DIR}`)
  },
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
