// Copies MediaPipe's WebAssembly runtime from node_modules into public/, so the /hands
// page serves it from this site (no other server, works offline). Runs before dev and
// build. The hand model (public/mediapipe/hand_landmarker.task) is committed.
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const from = join(root, 'node_modules/@mediapipe/tasks-vision/wasm')
const to = join(root, 'public/mediapipe/wasm')
const files = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']

mkdirSync(to, { recursive: true })
for (const name of files) {
  const src = join(from, name)
  const dst = join(to, name)
  if (!existsSync(src)) throw new Error(`Missing ${src}: run npm install.`)
  if (existsSync(dst) && statSync(dst).size === statSync(src).size && statSync(dst).mtimeMs >= statSync(src).mtimeMs) continue
  copyFileSync(src, dst)
}
