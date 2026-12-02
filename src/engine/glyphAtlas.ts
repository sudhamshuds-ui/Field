import { CanvasTexture, ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, type Texture } from 'three'
const CELL = 128
export const SYMBOLS = '+-×÷=#*%/<>°·~^|'
const CHARS = `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ${SYMBOLS}`
export const SLOT_COUNT = CHARS.length
export const SYMBOL_BASE = 36
export const SYMBOL_COUNT = SYMBOLS.length
const WORD_W = 320
const WORD_H = 140
export const WORD_ASPECT = WORD_W / WORD_H

const FONT_FAMILY = '"IBM Plex Mono"'
const FONT_WEIGHT = 500

export class GlyphAtlas {
  readonly charTexture: Texture
  readonly wordTexture: Texture
  wordCount = 1
  private readonly charCanvas = document.createElement('canvas')
  private readonly wordCanvas = document.createElement('canvas')
  private pending = ''
  private token = 0

  constructor() {
    this.charTexture = this.makeTexture(this.charCanvas)
    this.wordTexture = this.makeTexture(this.wordCanvas)
    this.redraw()
  }

  sync() {
    if (this.pending === 'ready') return
    this.pending = 'ready'
    const token = ++this.token
    this.redraw()
    void document.fonts
      .load(`${FONT_WEIGHT} ${CELL}px ${FONT_FAMILY}`)
      .then(() => document.fonts.ready)
      .then(() => {
        if (token !== this.token) return
        this.redraw()
      })
      .catch(() => {
        /* canvas falls back to a default face */
      })
  }

  dispose() {
    this.charTexture.dispose()
    this.wordTexture.dispose()
  }

  private redraw() {
    const words = ['signal', 'noise', 'bias', 'drift', 'field', 'pulse']
    this.drawChars()
    this.drawWords(words)
  }

  private drawChars() {
    const canvas = this.charCanvas
    canvas.width = CELL * CHARS.length
    canvas.height = CELL
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let i = 0; i < CHARS.length; i++) {
      const ch = CHARS[i]
      let size = Math.floor(CELL * 0.74)
      ctx.font = `${FONT_WEIGHT} ${size}px ${FONT_FAMILY}`
      while (ctx.measureText(ch).width > CELL * 0.84 && size > 16) {
        size -= 2
        ctx.font = `${FONT_WEIGHT} ${size}px ${FONT_FAMILY}`
      }
      ctx.fillText(ch, (i + 0.5) * CELL, CELL * 0.54)
    }
    this.charTexture.needsUpdate = true
  }

  private drawWords(words: string[]) {
    const canvas = this.wordCanvas
    canvas.width = WORD_W * words.length
    canvas.height = WORD_H
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    words.forEach((word, i) => {
      let size = 92
      ctx.font = `${FONT_WEIGHT} ${size}px ${FONT_FAMILY}`
      while (ctx.measureText(word).width > WORD_W * 0.9 && size > 14) {
        size -= 3
        ctx.font = `${FONT_WEIGHT} ${size}px ${FONT_FAMILY}`
      }
      ctx.fillText(word, (i + 0.5) * WORD_W, WORD_H * 0.56)
    })
    this.wordCount = words.length
    this.wordTexture.needsUpdate = true
  }

  private makeTexture(canvas: HTMLCanvasElement): CanvasTexture {
    const tex = new CanvasTexture(canvas)
    tex.colorSpace = NoColorSpace
    tex.premultiplyAlpha = false
    tex.generateMipmaps = true
    tex.minFilter = LinearMipmapLinearFilter
    tex.magFilter = LinearFilter
    tex.wrapS = ClampToEdgeWrapping
    tex.wrapT = ClampToEdgeWrapping
    tex.flipY = true
    tex.needsUpdate = true
    return tex
  }
}
