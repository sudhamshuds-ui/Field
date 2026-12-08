import {
  AdditiveBlending,
  ClampToEdgeWrapping,
  HalfFloatType,
  DataTexture,
  GLSL3,
  FloatType,
  LinearFilter,
  Mesh,
  NearestFilter,
  NoColorSpace,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  Texture,
  VideoTexture,
  WebGLRenderer,
  WebGLRenderTarget,
  NoToneMapping,
  type Texture as TextureType,
  type TextureDataType,
} from 'three'
import { colorToRgb } from '../lib/color.ts'
import { PALETTES, copyParams, type Params } from '../params.ts'
import { activeEffect } from '../effects.ts'
import { srgbToOklab } from '../lib/color.ts'
import { GlyphAtlas, SLOT_COUNT, SYMBOL_BASE, SYMBOL_COUNT } from './glyphAtlas.ts'
import {
  BLOOM_DOWN_FRAG,
  BLOOM_PREFILTER_FRAG,
  BLOOM_UP_FRAG,
  CELL_FRAG,
  COPY_FRAG,
  COVERAGE_FRAG,
  DISPLAY_FRAG,
  FX_COMPOSE_FRAG,
  FX_FINISH_FRAG,
  PRESENCE_FRAG,
  SIM_FRAG,
  VERT,
  WARP_FRAG,
} from './shaders.ts'

export type Engine = {
  canvas: HTMLCanvasElement
  dispose: () => void
  setMedia: (file: File) => Promise<void>
  clearMedia: () => void
  clearFluid: () => void
  /** Start recording a take: the picture as it is now, then every pointer event and setting. */
  startTake: () => void
  /** Stop recording and return the take (null if nothing was recording), at most `maxSeconds` long. */
  stopTake: (maxSeconds?: number) => Take | null
  /** A take with no input: the next `seconds` of the piece from the picture as it is now. */
  clipTake: (seconds: number) => Take
  /** Free a take's GPU memory once it is no longer needed. */
  disposeTake: (take: Take) => void
  /** The frame's size in CSS pixels (export sizes follow its aspect). */
  frameSize: () => { width: number; height: number }
  /**
   * Render a take frame by frame on a fixed clock, at the given size, handing each frame to
   * onFrame straight after it is drawn. The live view pauses meanwhile and resumes after.
   */
  renderTake: (take: Take, options: RenderOptions) => Promise<void>
  setFpsListener: (fn: (fps: number) => void) => void
  /**
   * Where the piece shows, in CSS pixels from the canvas's top left, and whether it is a
   * fixed ratio on a surround. With motion, the frame eases there from wherever it is now.
   */
  setFrame: (rect: FrameRect, framed: boolean, motion?: FrameMotion) => void
  /** A PNG of just the frame, at device resolution. */
  snapshotFrame: () => Promise<Blob>
  /** Share of the frame lit by tiles in the frame just drawn (0..1). */
  coverage: () => number
  /**
   * Drive an extra pointer from outside (hand tracking): id 1 and up, a position in the
   * frame (0..1, y down, like the screen), and whether this sample clicks. It paints and
   * ripples exactly like your mouse, and takes record it. Null lifts it.
   */
  feedExtra: (id: number, at: { u: number; v: number; click?: boolean } | null) => void
}

export type FrameRect = { left: number; top: number; width: number; height: number }

/** One recorded input: pointer positions are relative to the frame (0..1, y up). */
export type TakeEvent =
  | { t: number; kind: 'move' | 'down'; u: number; v: number; id?: number }
  | { t: number; kind: 'up' | 'leave'; id?: number }
  | { t: number; kind: 'params'; params: Params }

/** A recorded (or clipped) stretch of the piece, ready to render at any size. */
export type Take = {
  /** The picture at the start (GPU state, owned by the engine). */
  start: SimState
  events: TakeEvent[]
  startParams: Params
  /** Engine clock (ms) at the start, so the slow noise drift carries on seamlessly. */
  startNow: number
  /** Seconds. */
  duration: number
  /** The frame's CSS size and the screen's CSS-to-device ratio when it was taken. */
  frameCssW: number
  frameCssH: number
  liveDpr: number
}

export type RenderOptions = {
  width: number
  height: number
  fps: number
  /** Called straight after each frame is drawn: read the canvas before awaiting anything. */
  onFrame: (canvas: HTMLCanvasElement, index: number, timestampUs: number) => void | Promise<void>
  onProgress?: (done: number) => void
  signal?: AbortSignal
  /**
   * Loops: settle before the first frame. The piece runs (without handing frames out)
   * whole loops at a time until a frame matches the one a loop earlier, at most this many
   * seconds, so the export starts mid-motion and its last frame leads into its first.
   */
  settleSeconds?: number
  /** Called once settling ends: how long it ran and whether the loop came round exactly. */
  onSettled?: (info: { seconds: number; settled: boolean }) => void
}

/** An auto cursor: position in the frame (0..1), heading, and its click schedule. */
type Cursor = {
  x: number
  y: number
  heading: number
  nextClick: number
  clicks: number
  prevKey: string
  pu: number
  pv: number
  /** Loop phase (0..1) last frame, for loop clicks; NaN when not looping. */
  lp: number
}

/** The simulation at a moment, mapped to its frame, plus the CPU state that goes with it. */
type SimState = {
  rt: WebGLRenderTarget
  pr: WebGLRenderTarget
  warp: WebGLRenderTarget
  cursors: Cursor[]
  cursorClock: number
  cursorSeed: number
  idleFor: number
  stir: number
}
/** Duration in ms and an easing: time 0..1 to progress 0..1. */
export type FrameMotion = { duration: number; ease: (x: number) => number }

/** A CSS cubic-bezier(x1, y1, x2, y2) as a function of progress 0..1. */
export function cubicBezier([x1, y1, x2, y2]: [number, number, number, number]) {
  const bx = (t: number) => 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3
  const by = (t: number) => 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3
  return (x: number) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let lo = 0
    let hi = 1
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      if (bx(mid) < x) lo = mid
      else hi = mid
    }
    return by((lo + hi) / 2)
  }
}

/** Your pointer, two hands and up to six auto cursors fit in the shaders' stroke arrays. */
const MAX_STROKES = 10
export const MAX_CURSORS = 6

/**
 * One pointer's contribution to a frame: the segment it swept (UV, y up), how much it
 * paints and ripples, its velocity (UV/s) for drag, and its ink position on the palette.
 */
type Stroke = {
  u0: number
  v0: number
  u1: number
  v1: number
  paint: number
  wave: number
  /** Height added to the wave this frame. */
  drive: number
  stir: number
  radius: number
  vx: number
  vy: number
  inkT: number
}

/** How far into a move the Field easing reaches full speed (fraction of its time). */
const RUN_UP = 0.18

/** Slope of an easing at x (progress per unit time). */
function slope(ease: (x: number) => number, x: number) {
  const h = 1e-4
  return (ease(Math.min(1, x + h)) - ease(Math.max(0, x - h))) / (Math.min(1, x + h) - Math.max(0, x - h))
}

/** The easing from phase s onward, rescaled to run 0..1. */
function fromPhase(ease: (x: number) => number, s: number): (x: number) => number {
  const p0 = ease(s)
  return (x) => (ease(s + (1 - s) * x) - p0) / (1 - p0)
}

/**
 * The phase s in the curve's run-up at which a new move of `distance` over `duration`
 * (the full-curve duration) starts at `speed` (distance per ms): it carries on at the
 * speed the frame already has, with no stall and no surge.
 */
function matchPhase(ease: (x: number) => number, speed: number, distance: number, duration: number) {
  const startSpeed = (s: number) => (distance * slope(ease, s)) / ((1 - ease(s)) * duration)
  if (distance <= 1e-6 || speed <= startSpeed(0)) return 0
  if (speed >= startSpeed(RUN_UP)) return RUN_UP
  let lo = 0
  let hi = RUN_UP
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (startSpeed(mid) < speed) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** One pointer: its latest sample, how it is moving, and its own stroke state. */
type Pointer = ReturnType<typeof makePointer>

function makePointer() {
  return {
    x: 0,
    y: 0,
    inside: false,
    primed: false,
    speed: 0,
    travel: 0,
    vx: 0,
    vy: 0,
    buttons: 0,
    accel: 0,
    t: performance.now(),
    click: 0,
    /** performance.now() of the last event that actually moved the pointer. */
    movedAt: 0,
    /** True if a real move arrived since the last frame (covers slow frame rates). */
    movedThisFrame: false,
    /** Seconds since it last painted or clicked: a move after a pause starts with a burst. */
    idleFor: 1,
    /** 0..1: how much it still pushes nearby tiles. Eases out once it stops. */
    stir: 0,
    /** Position (0..1) at the end of the last frame, for the swept segment. */
    prevU: 0.5,
    prevV: 0.5,
    hasPrev: false,
  }
}

export function createEngine(canvas: HTMLCanvasElement, params: Params): Engine {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
    // Snapshot and recording copy the canvas in the same task as the render, so the
    // drawing buffer does not need preserving, and the browser can swap it cheaply.
    preserveDrawingBuffer: false,
    stencil: false,
  })
  const gl = renderer.getContext() as WebGL2RenderingContext
  if (!gl) throw new Error('WebGL is not available in this browser.')
  renderer.setClearColor(0x000000, 1)
  renderer.toneMapping = NoToneMapping
  renderer.debug.onShaderError = (_context, _program, vertexShader, fragmentShader) => {
    const vs = _context.getShaderInfoLog(vertexShader)
    const fs = _context.getShaderInfoLog(fragmentShader)
    console.error('Shader error', vs, fs)
  }

  const simType = gl.getExtension('EXT_color_buffer_float') ? FloatType : UnsignedByteType
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const geometry = new PlaneGeometry(2, 2)

  // The visible frame (x0, y0, x1, y1 in UV, y up), shared by every pass. The canvas
  // always covers the whole window; the frame is the part that shows the piece.
  const frameVec = new Vector4(0, 0, 1, 1)

  const simUniforms = {
    uFrame: { value: frameVec },
    uState: { value: null as TextureType | null },
    uTexel: { value: new Vector2(1 / 480, 1 / 270) },
    uResolution: { value: new Vector2(480, 270) },
    uImp: { value: Array.from({ length: MAX_STROKES }, () => new Vector4()) },
    uImpAmt: { value: new Array<number>(MAX_STROKES).fill(0) },
    uImpCount: { value: 0 },
    uRadius: { value: 0.02 },
    uDt: { value: 1 / 120 },
    uC2: { value: 40000 },
    uDamp: { value: 3.2 },
    uBlur: { value: 0.045 },
    uTime: { value: 0 },
  }
  const simMat = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERT,
    fragmentShader: SIM_FRAG,
    uniforms: simUniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    precision: 'highp',
  })
  const simScene = new Scene()
  simScene.add(new Mesh(geometry, simMat))

  const warpUniforms = {
    uState: { value: null as TextureType | null },
    uFluid: { value: null as TextureType | null },
    uDt: { value: 1 / 60 },
  }
  const warpMat = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERT,
    fragmentShader: WARP_FRAG,
    uniforms: warpUniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    precision: 'highp',
  })
  const warpScene = new Scene()
  warpScene.add(new Mesh(geometry, warpMat))

  const presUniforms = {
    uFrame: { value: frameVec },
    uPresence: { value: null as TextureType | null },
    uFluid: { value: null as TextureType | null },
    uResolution: { value: new Vector2(1, 1) },
    uTexel: { value: new Vector2(1 / 480, 1 / 270) },
    uDt: { value: 1 / 60 },
    uLifeDt: { value: 1 / 60 },
    uPersist: { value: 32 },
    uRadius: { value: 0.04 },
    uSeed: { value: 1 },
    uTime: { value: 0 },
    uSegA: { value: Array.from({ length: MAX_STROKES }, () => new Vector4()) },
    uSegB: { value: Array.from({ length: MAX_STROKES }, () => new Vector4()) },
    uSegVel: { value: Array.from({ length: MAX_STROKES }, () => new Vector2()) },
    uSegInk: { value: Array.from({ length: MAX_STROKES }, () => new Vector3()) },
    uSegCrest: { value: Array.from({ length: MAX_STROKES }, () => new Vector3()) },
    uSegCount: { value: 0 },
    uCoverage: { value: null as TextureType | null },
    /** Share of the screen that may be lit before new paint thins out. */
    uBudget: { value: 0.5 },
    /** Tile size in canvas pixels: how far the rim-inward death looks around. */
    uTilePx: { value: 18 },
  }
  const presMat = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERT,
    fragmentShader: PRESENCE_FRAG,
    uniforms: presUniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    precision: 'highp',
  })
  const presScene = new Scene()
  presScene.add(new Mesh(geometry, presMat))

  const stopColors = Array.from({ length: 10 }, () => new Vector3())
  const stopPos = new Float32Array(10)
  const dummyMedia = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
  dummyMedia.needsUpdate = true
  dummyMedia.colorSpace = NoColorSpace
  dummyMedia.magFilter = LinearFilter
  dummyMedia.minFilter = LinearFilter

  const viewUniforms = {
    uFrame: { value: frameVec },
    uSurround: { value: new Vector3(0, 0, 0) },
    uFramed: { value: 0 },
    uPx: { value: 1 },
    uFluid: { value: null as TextureType | null },
    uWarp: { value: null as TextureType | null },
    uPresence: { value: null as TextureType | null },
    uAtlas: { value: null as TextureType | null },
    uMedia: { value: dummyMedia as TextureType },
    uResolution: { value: new Vector2(1, 1) },
    uOrigin: { value: new Vector2(0, 0) },
    uGridSize: { value: new Vector2(1, 1) },
    uTile: { value: 12 },
    uPointer: { value: new Vector2(0.5, 0.5) },
    uTime: { value: 0 },
    uSeed: { value: 0 },
    uNoiseIntensity: { value: 1.4 },
    uNoiseScale: { value: 2.2 },
    uNoiseSpeed: { value: 0.14 },
    uPattern: { value: 0 },
    uShift: { value: 1 },
    uStopColors: { value: stopColors },
    uStopPos: { value: stopPos },
    uBackground: { value: new Vector3() },
    uGapColor: { value: new Vector3() },
    uGap: { value: 1 },
    uCutoff: { value: 0.4 },
    uContent: { value: 1 },
    uGlyphFrac: { value: 0.5 },
    uGlyphPx: { value: 16 },
    uScaleWithTile: { value: 1 },
    uAutoContrast: { value: 1 },
    uTextColor: { value: new Vector3(1, 1, 1) },
    uSymbolBase: { value: SYMBOL_BASE },
    uSymbolCount: { value: SYMBOL_COUNT },
    uHasMedia: { value: 0 },
    uMediaBlend: { value: 0 },
    uMediaSize: { value: new Vector2(1, 1) },
    uSlotCount: { value: SLOT_COUNT },
    uTokens: { value: Array.from({ length: 16 }, () => new Vector2(-1, -1)) },
    uTokenCount: { value: 0 },
    uCells: { value: null as TextureType | null },
    uCellCount: { value: [2, 2] as [number, number] },
    /** A tile whose quarters are all at least this big draws whole; below, it splits. */
    uSplitAt: { value: 0.62 },
    /** Scramble effect: chance a tile on a crest shows a random value, and changes a second. */
    uScramble: { value: 0 },
    uScrambleRate: { value: 12 },
    /** Loop length in seconds, 0 when not looping: the drifting fields come back around. */
    uLoopT: { value: 0 },
  }
  const viewMat = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERT,
    fragmentShader: DISPLAY_FRAG,
    uniforms: viewUniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    precision: 'highp',
  })
  const viewScene = new Scene()
  viewScene.add(new Mesh(geometry, viewMat))

  // Per-tile pass: shares its uniform objects with the display pass.
  const cellUniforms = {
    uFrame: viewUniforms.uFrame,
    uPresence: viewUniforms.uPresence,
    uFluid: viewUniforms.uFluid,
    uResolution: viewUniforms.uResolution,
    uOrigin: viewUniforms.uOrigin,
    uTile: viewUniforms.uTile,
    uCutoff: viewUniforms.uCutoff,
    uTime: viewUniforms.uTime,
    uSeed: viewUniforms.uSeed,
    uNoiseIntensity: viewUniforms.uNoiseIntensity,
    uNoiseScale: viewUniforms.uNoiseScale,
    uNoiseSpeed: viewUniforms.uNoiseSpeed,
    uPattern: viewUniforms.uPattern,
    uLoopT: viewUniforms.uLoopT,
    uStopLab: { value: Array.from({ length: 10 }, () => new Vector3()) },
    /** How much a stroke's own ink tints the flowing palette colour. */
    uDyeMix: { value: 0.35 },
  }
  const cellMat = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERT,
    fragmentShader: CELL_FRAG,
    uniforms: cellUniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    precision: 'highp',
  })
  const cellScene = new Scene()
  cellScene.add(new Mesh(geometry, cellMat))

  const coverageUniforms = { uPresence: { value: null as TextureType | null }, uFrame: { value: frameVec } }
  const coverageMat = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERT,
    fragmentShader: COVERAGE_FRAG,
    uniforms: coverageUniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const coverageScene = new Scene()
  coverageScene.add(new Mesh(geometry, coverageMat))

  const copyUniforms = {
    uSrc: { value: null as TextureType | null },
    uScale: { value: new Vector2(1, 1) },
    uOffset: { value: new Vector2(0, 0) },
  }
  const copyMat = new ShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERT,
    fragmentShader: COPY_FRAG,
    uniforms: copyUniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const copyScene = new Scene()
  copyScene.add(new Mesh(geometry, copyMat))

  // ---- Effects -------------------------------------------------------------------
  // With no effect showing, the display pass draws straight to the screen as it always
  // has. With any, it draws into fxScene, and two passes (compose, then finish) take it
  // to the screen. Bloom adds a small pyramid of half-size buffers.
  const fxType: TextureDataType = simType === FloatType ? HalfFloatType : UnsignedByteType
  const fxMaterial = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, additive = false) =>
    new ShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      ...(additive ? { blending: AdditiveBlending } : {}),
    })
  const fxScene = new Scene()
  const fxQuad = new Mesh(geometry, viewMat)
  fxScene.add(fxQuad)

  const composeUniforms = {
    uScene: { value: null as TextureType | null },
    uFluid: { value: null as TextureType | null },
    uBloom: { value: dummyMedia as TextureType },
    uPrev: { value: dummyMedia as TextureType },
    uFrame: { value: frameVec },
    uResolution: { value: new Vector2(1, 1) },
    uPx: { value: 1 },
    uRefract: { value: 0 },
    uAberrRipple: { value: 0 },
    uAberrLens: { value: 0 },
    uBloomAmount: { value: 0 },
    uTrail: { value: 0 },
  }
  const composeMat = fxMaterial(FX_COMPOSE_FRAG, composeUniforms)
  const finishUniforms = {
    uSrc: { value: null as TextureType | null },
    uFrame: { value: frameVec },
    uResolution: { value: new Vector2(1, 1) },
    uPx: { value: 1 },
    uTime: { value: 0 },
    uScan: { value: 0 },
    uScanPitch: { value: 3 },
    uVignette: { value: 0 },
    uVignetteSize: { value: 0.5 },
    uGrain: { value: 0 },
    uGrainSize: { value: 1 },
  }
  const finishMat = fxMaterial(FX_FINISH_FRAG, finishUniforms)
  const prefilterUniforms = {
    uSrc: { value: null as TextureType | null },
    uTexel: { value: new Vector2(1, 1) },
    uFrame: { value: frameVec },
    uThreshold: { value: 0.6 },
  }
  const prefilterMat = fxMaterial(BLOOM_PREFILTER_FRAG, prefilterUniforms)
  const downUniforms = { uSrc: { value: null as TextureType | null }, uTexel: { value: new Vector2(1, 1) } }
  const downMat = fxMaterial(BLOOM_DOWN_FRAG, downUniforms)
  const upUniforms = {
    uSrc: { value: null as TextureType | null },
    uTexel: { value: new Vector2(1, 1) },
    uWeight: { value: 1 },
  }
  const upMat = fxMaterial(BLOOM_UP_FRAG, upUniforms, true)

  let fxW = 0
  let fxH = 0
  let fxSceneRt: WebGLRenderTarget | null = null
  let trailA: WebGLRenderTarget | null = null
  let trailB: WebGLRenderTarget | null = null
  let bloomMips: WebGLRenderTarget[] = []
  /** False until the effects have drawn a frame since they were last off: trails start clean. */
  let fxPrimed = false

  function disposeFx() {
    for (const rt of [fxSceneRt, trailA, trailB, ...bloomMips]) rt?.dispose()
    fxSceneRt = trailA = trailB = null
    bloomMips = []
    fxW = fxH = 0
  }

  function ensureFx(w: number, h: number) {
    if (w === fxW && h === fxH && fxSceneRt) return
    disposeFx()
    fxW = w
    fxH = h
    fxSceneRt = makeTarget(w, h, fxType)
    trailA = makeTarget(w, h, fxType)
    trailB = makeTarget(w, h, fxType)
    clearTarget(trailA)
    clearTarget(trailB)
    fxPrimed = false
    let bw = Math.max(1, Math.ceil(w / 2))
    let bh = Math.max(1, Math.ceil(h / 2))
    for (let i = 0; i < 6 && Math.min(bw, bh) >= 4; i++) {
      bloomMips.push(makeTarget(bw, bh, fxType))
      bw = Math.max(1, Math.ceil(bw / 2))
      bh = Math.max(1, Math.ceil(bh / 2))
    }
  }

  function fxPass(mat: ShaderMaterial, target: WebGLRenderTarget | null) {
    fxQuad.material = mat
    renderer.setRenderTarget(target)
    renderer.render(fxScene, camera)
  }

  /** The effects' settings this frame, or null when none is showing. */
  function fxSettings() {
    const list = params.effects
    if (!list || !list.some((l) => l.on)) return null
    return {
      aberration: activeEffect(list, 'aberration'),
      refraction: activeEffect(list, 'refraction'),
      bloom: activeEffect(list, 'bloom'),
      grain: activeEffect(list, 'grain'),
      trails: activeEffect(list, 'trails'),
      scanlines: activeEffect(list, 'scanlines'),
      vignette: activeEffect(list, 'vignette'),
    }
  }

  /** Scramble lives in the display pass itself: it picks what the tiles show. */
  function updateScramble() {
    const sc = activeEffect(params.effects ?? [], 'scramble')
    // Reduced motion: no flicker.
    viewUniforms.uScramble.value = sc && !reduceMotion ? sc.amount / 100 : 0
    viewUniforms.uScrambleRate.value = sc ? 4 + (sc.speed / 100) * 26 : 12
  }

  /** Draw the frame: straight to the screen, or through the effects when any is on. */
  function present(dt: number) {
    const fx = fxSettings()
    // Screen-only effects need a frame to post-process; the scramble is already drawn.
    const post = fx && (fx.aberration || fx.refraction || fx.bloom || fx.grain || fx.trails || fx.scanlines || fx.vignette)
    if (!fx || !post) {
      fxPrimed = false
      renderer.setRenderTarget(null)
      renderer.render(viewScene, camera)
      return
    }
    const w = canvas.width
    const h = canvas.height
    ensureFx(w, h)
    const sceneRt = fxSceneRt as WebGLRenderTarget
    renderer.setRenderTarget(sceneRt)
    renderer.render(viewScene, camera)
    const px = cssPx()

    let bloomAmount = 0
    if (fx.bloom && bloomMips.length > 0) {
      const b = fx.bloom
      prefilterUniforms.uSrc.value = sceneRt.texture
      prefilterUniforms.uTexel.value.set(1 / w, 1 / h)
      prefilterUniforms.uThreshold.value = 0.15 + (b.threshold / 100) * 0.8
      fxPass(prefilterMat, bloomMips[0])
      for (let i = 1; i < bloomMips.length; i++) {
        const src = bloomMips[i - 1]
        downUniforms.uSrc.value = src.texture
        downUniforms.uTexel.value.set(1 / src.width, 1 / src.height)
        fxPass(downMat, bloomMips[i])
      }
      // Back up the pyramid, each level adding its blur onto the next larger one. The
      // radius weights the wide, low levels: small is a tight halo, large a broad haze.
      const autoClear = renderer.autoClear
      renderer.autoClear = false
      for (let i = bloomMips.length - 1; i > 0; i--) {
        const src = bloomMips[i]
        upUniforms.uSrc.value = src.texture
        upUniforms.uTexel.value.set(1 / src.width, 1 / src.height)
        upUniforms.uWeight.value = 0.3 + (b.radius / 100) * 0.75
        fxPass(upMat, bloomMips[i - 1])
      }
      renderer.autoClear = autoClear
      bloomAmount = (b.amount / 100) * 1.4
    }

    const prev = trailA as WebGLRenderTarget
    const next = trailB as WebGLRenderTarget
    composeUniforms.uScene.value = sceneRt.texture
    composeUniforms.uFluid.value = rtA.texture
    composeUniforms.uBloom.value = bloomAmount > 0 ? bloomMips[0].texture : dummyMedia
    composeUniforms.uPrev.value = prev.texture
    composeUniforms.uResolution.value.set(w, h)
    composeUniforms.uPx.value = px
    const motionOk = !reduceMotion
    composeUniforms.uRefract.value = fx.refraction && motionOk ? fx.refraction.amount / 100 : 0
    composeUniforms.uAberrRipple.value = fx.aberration ? fx.aberration.ripple / 100 : 0
    composeUniforms.uAberrLens.value = fx.aberration ? fx.aberration.lens / 100 : 0
    composeUniforms.uBloomAmount.value = bloomAmount
    // Share of the last frame kept, per second rather than per frame, so 60 Hz, 120 Hz
    // and exports leave trails of the same length.
    const keep60 = fx.trails ? 0.7 + (fx.trails.length / 100) * 0.26 : 0
    composeUniforms.uTrail.value = fx.trails && fxPrimed ? Math.pow(keep60, dt * 60) : 0
    fxPass(composeMat, next)
    trailA = next
    trailB = prev
    fxPrimed = true

    finishUniforms.uSrc.value = next.texture
    finishUniforms.uResolution.value.set(w, h)
    finishUniforms.uPx.value = px
    // Reduced motion: the grain holds still.
    finishUniforms.uTime.value = reduceMotion ? 0 : clockSeconds()
    finishUniforms.uScan.value = fx.scanlines ? fx.scanlines.amount / 100 : 0
    finishUniforms.uScanPitch.value = fx.scanlines ? fx.scanlines.spacing : 3
    finishUniforms.uVignette.value = fx.vignette ? fx.vignette.amount / 100 : 0
    finishUniforms.uVignetteSize.value = fx.vignette ? fx.vignette.size / 100 : 0.5
    finishUniforms.uGrain.value = fx.grain ? fx.grain.amount / 100 : 0
    finishUniforms.uGrainSize.value = fx.grain ? fx.grain.size : 1
    fxPass(finishMat, null)
  }

  const atlas = new GlyphAtlas()
  viewUniforms.uAtlas.value = atlas.charTexture

  let rtA = makeTarget(32, 32, simType)
  let rtB = makeTarget(32, 32, simType)
  let prA = makeTarget(32, 32, simType)
  let prB = makeTarget(32, 32, simType)
  let warpA = makeTarget(32, 32, simType)
  let warpB = makeTarget(32, 32, simType)
  let simW = 32
  let simH = 32
  let cellCols = 1
  let cellRows = 1
  let cellRt = makeTarget(2, 2, simType, true)
  const coverageRt = makeTarget(1, 1, simType, true)
  clearTarget(coverageRt)
  presUniforms.uCoverage.value = coverageRt.texture
  clearTarget(rtA)
  clearTarget(rtB)
  clearTarget(prA)
  clearTarget(prB)
  clearTarget(warpA)
  clearTarget(warpB)

  const motionQuery =
    typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
  let reduceMotion = motionQuery?.matches ?? false
  const onMotionPref = (event: MediaQueryListEvent) => {
    reduceMotion = event.matches
  }
  motionQuery?.addEventListener('change', onMotionPref)

  /** Your mouse or finger. Hands (the /hands page) get pointers of their own. */
  const pointer = makePointer()
  /** Extra pointers by id (1 and up), fed from outside: hand tracking. */
  const extra = new Map<number, Pointer>()
  /** A pointer by id: 0 is your mouse or finger. */
  const pointerFor = (id: number) => {
    if (id === 0) return pointer
    let p = extra.get(id)
    if (!p) {
      p = makePointer()
      extra.set(id, p)
    }
    return p
  }
  let mediaTex: TextureType | null = null
  let mediaVideo: HTMLVideoElement | null = null
  let mediaUrl: string | null = null
  let disposed = false
  let paused = false
  /** True while a take renders: the live loop, pointer input and resizes stand aside. */
  let exporting = false
  /** CSS px to canvas px. Null: the screen's own ratio. Set while exporting at another size. */
  let pxScale: number | null = null
  /** Pointer speeds are in canvas px; while exporting this keeps them equal to the screen's. */
  let speedScale = 1
  /** The engine clock for the frame being drawn (ms): rAF time live, a fixed step when exporting. */
  let frameNow = performance.now()
  let fpsListener: (fps: number) => void = () => {}
  let frames = 0
  let fpsStamp = performance.now()
  let lastTime = performance.now()
  const t0 = performance.now()

  /** Loop length in seconds, or 0. Looping needs the auto cursors: they are what repeats. */
  function loopT() {
    return params.loop && params.auto ? params.loopSeconds : 0
  }

  /**
   * The piece's clock in seconds. Looping, it wraps at the loop length; every continuous
   * motion that reads it (colour drift, cursor paths, the ink sweep) comes back around
   * exactly, and the noise that only hashes it repeats too.
   */
  function clockSeconds(now = frameNow) {
    const s = (now - t0) / 1000
    const T = loopT()
    return T > 0 ? ((s % T) + T) % T : s
  }

  /** A slow 0..1 sway for ink colour; looping, a whole number of swings per loop. */
  function sweepAt() {
    const T = loopT()
    let w = 0.35
    if (T > 0) w = (2 * Math.PI * Math.max(1, Math.round((0.35 * T) / (2 * Math.PI)))) / T
    return Math.sin(clockSeconds() * w) * 0.5 + 0.5
  }

  function cssPx() {
    return pxScale ?? canvas.width / Math.max(1, canvas.clientWidth || canvas.width)
  }

  function makeTarget(width: number, height: number, type: TextureDataType, nearest = false) {
    const rt = new WebGLRenderTarget(width, height, {
      type,
      format: RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
      magFilter: nearest ? NearestFilter : LinearFilter,
      minFilter: nearest ? NearestFilter : LinearFilter,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
    })
    rt.texture.colorSpace = NoColorSpace
    return rt
  }

  function clearTarget(rt: WebGLRenderTarget) {
    const prev = renderer.getRenderTarget()
    renderer.setRenderTarget(rt)
    renderer.setClearColor(0x000000, 1)
    renderer.clear(true, false, false)
    renderer.setRenderTarget(prev)
  }

  /** Copy one state buffer into a new one of another size, stretched to fit. */
  type ScreenMap = { scale: [number, number]; offset: [number, number] }
  const IDENTITY: ScreenMap = { scale: [1, 1], offset: [0, 0] }

  function carry(from: WebGLRenderTarget, to: WebGLRenderTarget, map: ScreenMap = IDENTITY) {
    copyUniforms.uSrc.value = from.texture
    copyUniforms.uScale.value.set(map.scale[0], map.scale[1])
    copyUniforms.uOffset.value.set(map.offset[0], map.offset[1])
    renderer.setRenderTarget(to)
    renderer.render(copyScene, camera)
    renderer.setRenderTarget(null)
  }

  function resizeSim(viewW: number, viewH: number, map: ScreenMap = IDENTITY) {
    const aspect = viewW / Math.max(1, viewH)
    const long = 640
    const w = aspect >= 1 ? long : Math.max(64, Math.round(long * aspect))
    const h = aspect >= 1 ? Math.max(64, Math.round(long / aspect)) : long
    if (w === simW && h === simH) {
      if (map === IDENTITY) return
      // Same buffer size but the canvas moved or scaled on screen: remap in place.
      carry(rtA, rtB, map)
      carry(prA, prB, map)
      carry(warpA, warpB, map)
      ;[rtA, rtB] = [rtB, rtA]
      ;[prA, prB] = [prB, prA]
      ;[warpA, warpB] = [warpB, warpA]
      return
    }
    simW = w
    simH = h
    const build = (type: TextureDataType) => {
      const next = {
        rtA: makeTarget(w, h, type),
        rtB: makeTarget(w, h, type),
        prA: makeTarget(w, h, type),
        prB: makeTarget(w, h, type),
        warpA: makeTarget(w, h, type),
        warpB: makeTarget(w, h, type),
      }
      for (const rt of Object.values(next)) clearTarget(rt)
      return next
    }
    let next = build(simType)
    const gl2 = renderer.getContext()
    renderer.setRenderTarget(next.rtA)
    const ok = gl2.checkFramebufferStatus(gl2.FRAMEBUFFER) === gl2.FRAMEBUFFER_COMPLETE
    renderer.setRenderTarget(null)
    if (!ok && simType !== UnsignedByteType) {
      for (const rt of Object.values(next)) rt.dispose()
      next = build(UnsignedByteType)
    }
    // Keep the picture through a resize (panel, aspect ratio, fullscreen, rotation),
    // pinned to where it is on screen instead of stretched to the new shape.
    carry(rtA, next.rtA, map)
    carry(prA, next.prA, map)
    carry(warpA, next.warpA, map)
    for (const rt of [rtA, rtB, prA, prB, warpA, warpB]) rt.dispose()
    ;({ rtA, rtB, prA, prB, warpA, warpB } = next)
  }

  function resizeCells(viewW: number, viewH: number, tile: number) {
    const cols = Math.max(1, Math.ceil(viewW / tile))
    const rows = Math.max(1, Math.ceil(viewH / tile))
    if (cols === cellCols && rows === cellRows) return
    cellCols = cols
    cellRows = rows
    cellRt.dispose()
    // Two sub-cells per tile on each axis: a tile on a rim can split into four.
    cellRt = makeTarget(cols * 2, rows * 2, simType, true)
    viewUniforms.uCellCount.value = [cols * 2, rows * 2]
  }

  /** The active palette's colours: a built-in one, or the custom stops (2 or more). */
  function paletteColors(): string[] {
    if (params.palette === 'custom' && params.customColors.length >= 2) return params.customColors
    return PALETTES[params.palette as keyof typeof PALETTES] ?? PALETTES.reference
  }

  function stepCoverage() {
    coverageUniforms.uPresence.value = prA.texture
    renderer.setRenderTarget(coverageRt)
    renderer.render(coverageScene, camera)
    renderer.setRenderTarget(null)
  }

  function stepCells() {
    renderer.setRenderTarget(cellRt)
    renderer.render(cellScene, camera)
    renderer.setRenderTarget(null)
    viewUniforms.uCells.value = cellRt.texture
  }

  function applyView() {
    const pr = Math.min(window.devicePixelRatio || 1, 1.75)
    renderer.setPixelRatio(pr)
    const w = Math.max(2, canvas.clientWidth || window.innerWidth)
    const h = Math.max(2, canvas.clientHeight || window.innerHeight)
    renderer.setSize(w, h, false)
    resizeSim(canvas.width, canvas.height, screenMap())
  }

  /** Where the canvas was on screen at the last resize (CSS pixels). */
  let lastRect: DOMRect | null = null

  /**
   * Map a point of the canvas as it is now to the same screen point in the canvas as
   * it was. UVs run left to right and bottom to top.
   */
  function screenMap(): ScreenMap {
    const r = canvas.getBoundingClientRect()
    const o = lastRect
    lastRect = r
    if (!o || o.width < 1 || o.height < 1) return IDENTITY
    if (o.left === r.left && o.top === r.top && o.width === r.width && o.height === r.height) return IDENTITY
    return {
      scale: [r.width / o.width, r.height / o.height],
      offset: [(r.left - o.left) / o.width, (o.bottom - r.bottom) / o.height],
    }
  }



  function updateGrid(viewW: number, viewH: number) {
    const dpr = cssPx()
    const tile = Math.max(4, params.tileSize * dpr)
    viewUniforms.uTile.value = tile
    viewUniforms.uOrigin.value.set(0, 0)
    viewUniforms.uGridSize.value.set(viewW, viewH)
    resizeCells(viewW, viewH, tile)
  }

  function updateUniforms(now: number) {
    const viewW = canvas.width
    const viewH = canvas.height
    const dpr = cssPx()
    updateGrid(viewW, viewH)
    atlas.sync()
    viewUniforms.uResolution.value.set(viewW, viewH)
    viewUniforms.uTime.value = clockSeconds(now)
    viewUniforms.uLoopT.value = loopT()
    const pu = canvas.width > 0 ? pointer.x / canvas.width : 0.5
    const pv = canvas.height > 0 ? pointer.y / canvas.height : 0.5
    viewUniforms.uPointer.value.set(pu, pv)
    viewUniforms.uSeed.value = params.noiseSeed
    viewUniforms.uNoiseIntensity.value = 1.05
    viewUniforms.uNoiseScale.value = params.noiseScale
    viewUniforms.uNoiseSpeed.value = 0.025 + params.speed * 0.08
    viewUniforms.uPattern.value = params.pattern === 'worley' ? 1 : params.pattern === 'ridged' ? 2 : 0
    // Reduced motion: tiles hold their place (no mesh stretch); spawn and colour stay.
    viewUniforms.uShift.value = reduceMotion ? 0 : (0.8 + params.strength * 1.8) * 2.0
    viewUniforms.uGap.value = Math.max(0, params.gap) * dpr
    viewUniforms.uCutoff.value = params.cutoff
    viewUniforms.uContent.value =
      params.content === 'numbers'
        ? 1
        : params.content === 'letters'
          ? 2
          : params.content === 'symbols'
            ? 3
            : params.content === 'tokens'
              ? 4
              : 0
    syncTokens()
    viewUniforms.uGlyphFrac.value = 0.72
    viewUniforms.uGlyphPx.value = 16 * dpr
    viewUniforms.uScaleWithTile.value = 1
    viewUniforms.uAutoContrast.value = 1
    viewUniforms.uTextColor.value.set(1, 1, 1)
    viewUniforms.uBackground.value.set(0, 0, 0)
    viewUniforms.uGapColor.value.set(0, 0, 0)
    // Walk the whole palette evenly into ten stops (some palettes have more than ten).
    for (let i = 0; i < 10; i++) {
      const rgb = samplePalette(paletteColors(), i / 9)
      stopColors[i].set(rgb[0], rgb[1], rgb[2])
      stopPos[i] = i / 9
      // A stop's opacity: over the black background, colour at opacity k is the colour
      // scaled by k in linear light, which in OKLab is exactly a scale by cbrt(k).
      const k = Math.cbrt(rgb[3])
      const [L, a, b] = srgbToOklab([rgb[0], rgb[1], rgb[2]])
      cellUniforms.uStopLab.value[i].set(L * k, a * k, b * k)
    }
    viewUniforms.uMediaBlend.value = params.mediaBlend
    if (mediaVideo && mediaTex) {
      viewUniforms.uMediaSize.value.set(mediaVideo.videoWidth || 1, mediaVideo.videoHeight || 1)
    }
  }

  let tokenKey = ''
  /** Custom tile text into atlas slots, only when the list changes. */
  function syncTokens() {
    const tokens = params.tokens.filter((t) => Array.from(t).length > 0).slice(0, 16)
    const key = tokens.join('\u0000')
    if (key === tokenKey) return
    tokenKey = key
    const slots = atlas.slotsFor(tokens)
    const out = viewUniforms.uTokens.value
    for (let i = 0; i < 16; i++) {
      const s = slots[i]
      out[i].set(s?.[0] ?? -1, s?.[1] ?? -1)
    }
    viewUniforms.uTokenCount.value = tokens.length
    viewUniforms.uSlotCount.value = atlas.slotCount
  }

  function stepFluid(dt: number, strokes: Stroke[]) {
    const smooth = clamp01(params.smoothness)
    const waveSpeed = 210 + params.speed * 55
    // Edges reflect now instead of absorbing, so damping carries all the settling:
    // a ripple bounces off the frame once or twice, then calms to zero.
    simUniforms.uDamp.value = 1.25 + (1 - smooth) * 0.8
    simUniforms.uC2.value = waveSpeed * waveSpeed
    simUniforms.uBlur.value = 0.045
    // Brush size scales the ripple source too (1.0 at the default 0.42).
    simUniforms.uRadius.value = (0.016 + smooth * 0.008) * (0.6 + params.reveal * 0.95)
    simUniforms.uTime.value = clockSeconds()
    simUniforms.uResolution.value.set(canvas.width, canvas.height)
    simUniforms.uTexel.value.set(1 / simW, 1 / simH)

    // The wave is only stable at small steps, so a long frame takes several. Cap the
    // simulated time per frame: after a hitch the wave runs a touch slow for one frame
    // instead of spending 80 passes catching up, which made the next frame slow too.
    const maxStep = 1 / 400
    const maxSteps = 16
    const simTime = Math.min(Math.max(dt, maxStep), maxStep * maxSteps)
    const steps = Math.max(1, Math.ceil(simTime / maxStep - 1e-6))
    const step = simTime / steps
    const active = strokes.filter((s) => s.drive > 0.0005).slice(0, MAX_STROKES)
    simUniforms.uImpCount.value = active.length
    for (let i = 0; i < steps; i++) {
      // Spread each impulse along the path its pointer swept this frame.
      const f = (i + 1) / steps
      active.forEach((s, j) => {
        simUniforms.uImp.value[j].set(s.u0 + (s.u1 - s.u0) * f, s.v0 + (s.v1 - s.v0) * f, s.vx, s.vy)
        simUniforms.uImpAmt.value[j] = s.drive / steps
      })
      simUniforms.uDt.value = step
      simUniforms.uState.value = rtA.texture
      renderer.setRenderTarget(rtB)
      renderer.render(simScene, camera)
      const swap = rtA
      rtA = rtB
      rtB = swap
    }
    renderer.setRenderTarget(null)
    viewUniforms.uFluid.value = rtA.texture
  }

  function stepWarp(easeDt: number) {
    warpUniforms.uDt.value = easeDt
    warpUniforms.uFluid.value = rtA.texture
    warpUniforms.uState.value = warpA.texture
    renderer.setRenderTarget(warpB)
    renderer.render(warpScene, camera)
    const swap = warpA
    warpA = warpB
    warpB = swap
    renderer.setRenderTarget(null)
    viewUniforms.uWarp.value = warpA.texture
  }

  function writeInk(target: Vector3, t: number) {
    const wrapped = ((t % 1) + 1) % 1
    const c = samplePalette(paletteColors(), wrapped)
    const k = Math.cbrt(c[3])
    const [L0, a0, b0] = srgbToOklab([c[0], c[1], c[2]])
    const [L, aa, bb] = [L0 * k, a0 * k, b0 * k]
    target.set(L, aa, bb)
  }

  /** A pointer's stroke this frame, or null when it adds nothing. */
  function userStroke(pointer: Pointer, dt: number, inkShift = 0): Stroke | null {
    pointer.speed *= Math.pow(0.5, dt / 0.22)
    if (pointer.speed < 30 * speedScale) pointer.speed = 0
    const u = pointer.x / canvas.width
    const v = pointer.y / canvas.height
    const u0 = pointer.hasPrev ? pointer.prevU : u
    const v0 = pointer.hasPrev ? pointer.prevV : v
    // Moving means a real move in the last few frames, faster than ~120 CSS px/s.
    // Measured per second, not per frame, so 60 Hz and 120 Hz screens agree.
    const dpr = cssPx()
    const recent = pointer.movedThisFrame || frameNow - pointer.movedAt < 45
    const moving = pointer.inside && recent && pointer.speed / Math.max(dpr, 0.5) > 120
    const clicking = pointer.click > 0
    const burst = moving && pointer.idleFor > 0.35
    if (!moving && !clicking) pointer.idleFor += dt
    else pointer.idleFor = 0
    const speedN = clamp01(pointer.speed / (650 * speedScale))
    const accelN = clamp01(pointer.accel / (9000 * speedScale))
    let paint = 0
    let wave = 0
    if (moving) {
      paint = Math.min(0.55, 0.34 + accelN * 0.1 + speedN * 0.08)
      if (clicking) paint = Math.max(paint, 0.55)
      if (burst) paint = Math.min(0.5, paint * 1.45)
      wave = (clicking ? 0.7 : 0.38) + params.strength * 0.2
    }
    let drive = 0
    if (pointer.inside && pointer.speed > 40 * speedScale) drive += Math.pow(speedN, 0.7) * (5 + params.strength * 9) * dt * 1.4
    if (clicking) drive += (0.85 + params.strength * 0.5) * 1.3
    if (reduceMotion) drive *= 0.5
    // The cursor's push on nearby tiles comes in fast and eases out over ~120 ms once
    // the pointer stops, leaves, or the finger lifts, so a still pointer never stirs.
    const stirTarget = (moving || clicking) && !reduceMotion ? 1 : 0
    const tau = stirTarget > pointer.stir ? 0.03 : 0.12
    pointer.stir += (stirTarget - pointer.stir) * (1 - Math.exp(-dt / tau))
    if (pointer.stir < 0.001) pointer.stir = 0
    const stir = pointer.stir
    if (paint === 0 && drive === 0 && stir === 0) return null
    const sweep = sweepAt()
    return {
      u0,
      v0,
      u1: u,
      v1: v,
      paint,
      wave,
      drive,
      stir,
      radius: burst ? 1.5 : 1,
      vx: moving && !reduceMotion ? pointer.vx : 0,
      vy: moving && !reduceMotion ? pointer.vy : 0,
      inkT: 0.2 + 0.68 * (sweep * 0.35 + u * 0.45 + v * 0.2) + inkShift,
    }
  }

  function stepPresence(dt: number, lifeDt: number, strokes: Stroke[]) {
    presUniforms.uDt.value = dt
    presUniforms.uLifeDt.value = lifeDt
    presUniforms.uPersist.value = 16 + params.persistence * 44
    presUniforms.uTilePx.value = viewUniforms.uTile.value
    // Brush size (params.reveal) sets how wide each stroke paints.
    presUniforms.uRadius.value = (0.04 + params.reveal * 0.09) * 1.15
    const list = strokes.slice(0, MAX_STROKES)
    presUniforms.uSegCount.value = list.length
    list.forEach((s, i) => {
      presUniforms.uSegA.value[i].set(s.u0, s.v0, s.u1, s.v1)
      presUniforms.uSegB.value[i].set(s.paint, s.wave, s.stir, s.radius)
      presUniforms.uSegVel.value[i].set(s.vx, s.vy)
      writeInk(presUniforms.uSegInk.value[i], s.inkT)
      writeInk(presUniforms.uSegCrest.value[i], s.inkT + 0.14)
    })
    presUniforms.uSeed.value = params.noiseSeed
    presUniforms.uTime.value = clockSeconds()
    presUniforms.uTexel.value.set(1 / simW, 1 / simH)
    presUniforms.uResolution.value.set(canvas.width, canvas.height)
    presUniforms.uFluid.value = rtA.texture
    presUniforms.uPresence.value = prA.texture
    renderer.setRenderTarget(prB)
    renderer.render(presScene, camera)
    const swap = prA
    prA = prB
    prB = swap
    renderer.setRenderTarget(null)
    viewUniforms.uPresence.value = prA.texture
  }

  // Frame animation state: x0, y0, x1, y1 (UV) and how framed (0 Fit, 1 fixed ratio).
  const frame = {
    cur: [0, 0, 1, 1, 0] as [number, number, number, number, number],
    from: [0, 0, 1, 1, 0] as [number, number, number, number, number],
    to: [0, 0, 1, 1, 0] as [number, number, number, number, number],
    t0: 0,
    duration: 0,
    ease: null as ((x: number) => number) | null,
  }

  function applyFrame(f: [number, number, number, number, number]) {
    frame.cur = f
    frameVec.set(f[0], f[1], f[2], f[3])
    viewUniforms.uFramed.value = f[4]
    // Surround: black for Fit, a dark grey (#16161b) around a fixed ratio.
    viewUniforms.uSurround.value.set((0x16 / 255) * f[4], (0x16 / 255) * f[4], (0x1b / 255) * f[4])
  }

  function stepFrame(now: number) {
    viewUniforms.uPx.value = cssPx()
    if (!frame.ease) return
    const k = Math.min(1, (now - frame.t0) / Math.max(1, frame.duration))
    const e = frame.ease(k)
    applyFrame(frame.from.map((a, i) => a + (frame.to[i] - a) * e) as typeof frame.cur)
    if (k >= 1) frame.ease = null
  }

  /** One frame. Without draw it only advances the piece (a loop's warm-up). */
  function renderFrame(now: number, draw = true) {
    const rawDt = Math.max(0.001, (now - lastTime) / 1000)
    const dt = Math.min(0.2, rawDt)
    const lifeDt = Math.min(0.5, rawDt)
    lastTime = now
    frameNow = now
    if (canvas.width < 2 || canvas.height < 2) return
    if (recordingTake) noteParams()
    updateUniforms(now)
    updateScramble()
    stepFrame(now)
    const strokes: Stroke[] = []
    for (const [id, p] of [[0, pointer] as const, ...extra]) {
      settleVelocity(p, now, dt)
      // Each hand starts at its own place on the palette, like the auto cursors.
      const mine = userStroke(p, dt, id * 0.31)
      if (mine) strokes.push(mine)
    }
    strokes.push(...stepCursors(dt))
    stepFluid(dt, strokes)
    stepWarp(lifeDt)
    stepPresence(dt, lifeDt, strokes)
    stepCoverage()
    if (draw) stepCells()
    for (const p of [pointer, ...extra.values()]) {
      p.prevU = p.x / canvas.width
      p.prevV = p.y / canvas.height
      p.hasPrev = p.inside && p.primed
      p.click = 0
      p.travel = 0
      p.movedThisFrame = false
    }
    if (!draw) return
    present(dt)
    frames += 1
    if (now - fpsStamp > 500) {
      fpsListener((frames * 1000) / (now - fpsStamp))
      frames = 0
      fpsStamp = now
    }
  }

  /** Once the pointer has stopped, let its velocity fall to zero instead of keeping the last value. */
  function settleVelocity(pointer: Pointer, now: number, dt: number) {
    if (pointer.movedThisFrame || now - pointer.movedAt < 45) return
    const k = Math.exp(-dt / 0.08)
    pointer.vx *= k
    pointer.vy *= k
  }

  function loop(now: number) {
    if (disposed) return
    requestAnimationFrame(loop)
    if (paused) return
    renderFrame(now)
  }

  function onPointer(event: PointerEvent, click: boolean) {
    const target = event.target as HTMLElement | null
    // Controls (either panel, its popovers, any form field) never paint.
    if (exporting) return
    if (target?.closest('button, input, select, textarea, [data-ui], [class*="leva-"]')) return
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / Math.max(1, rect.width)
    const scaleY = canvas.height / Math.max(1, rect.height)
    const x = (event.clientX - rect.left) * scaleX
    const y = (rect.bottom - event.clientY) * scaleY
    recordPointer(0, click ? 'down' : 'move', x, y)
    feedPointer(pointer, x, y, performance.now(), click, event.buttons)
  }

  /** One pointer sample in canvas pixels. */
  function feedPointer(pointer: Pointer, x: number, y: number, now: number, click: boolean, buttons: number) {
    if (!pointer.primed) {
      pointer.primed = true
      pointer.speed = 0
      pointer.accel = 0
    } else {
      const dt = Math.max(0.008, (now - pointer.t) / 1000)
      const dx = x - pointer.x
      const dy = y - pointer.y
      const dist = Math.hypot(dx, dy)
      pointer.travel += dist
      // Smooth velocity over ~50 ms: raw per-event values are spiky, and they steer
      // the ripple's stretch and the drag on the dye.
      const rawVx = dx / Math.max(1, canvas.width) / dt
      const rawVy = dy / Math.max(1, canvas.height) / dt
      const blend = 1 - Math.exp(-dt / 0.05)
      pointer.vx += (rawVx - pointer.vx) * blend
      pointer.vy += (rawVy - pointer.vy) * blend
      if (dist >= 0.4) {
        pointer.movedAt = now
        pointer.movedThisFrame = true
      }
      if (dist < 0.4) {
        pointer.speed *= 0.85
        pointer.accel = 0
      } else {
        const speed = dist / dt
        pointer.accel = Math.abs(speed - pointer.speed) / dt
        pointer.speed = pointer.speed * 0.35 + speed * 0.65
      }
    }
    pointer.x = x
    pointer.y = y
    pointer.t = now
    pointer.inside = true
    pointer.buttons = buttons
    if (click) pointer.click = 1
  }

  // Auto mode: several cursors drift around the frame, forever. Each keeps a steady
  // speed (never slowing to a stop, so it always paints) and a heading that turns
  // smoothly, curving away from the frame edges. They click now and then, and they run
  // alongside your own pointer.
  const cursors: Cursor[] = []
  let cursorSeed = NaN
  let cursorClock = 0

  function seeded(k: number) {
    const x = Math.sin(params.noiseSeed * 12.9898 + k * 78.233) * 43758.5453
    return x - Math.floor(x)
  }

  function frameKey() {
    return frame.to.join(',')
  }

  function stepCursors(dt: number): Stroke[] {
    const want = params.auto && (exporting || !document.hidden) ? Math.max(1, Math.min(MAX_CURSORS, Math.round(params.cursors))) : 0
    if (cursorSeed !== params.noiseSeed) {
      cursors.length = 0
      cursorSeed = params.noiseSeed
    }
    while (cursors.length > want) cursors.pop()
    while (cursors.length < want) {
      const i = cursors.length
      cursors.push({
        x: 0.2 + 0.6 * seeded(40 + i * 7),
        y: 0.2 + 0.6 * seeded(41 + i * 7),
        heading: seeded(42 + i * 7) * Math.PI * 2,
        nextClick: cursorClock + 1.5 + seeded(43 + i * 7) * 4,
        clicks: 0,
        prevKey: '',
        pu: NaN,
        pv: NaN,
        lp: NaN,
      })
    }
    if (!want) return []
    if (loopT() > 0) return loopCursors(dt)
    cursorClock += dt
    // The cursors live in the frame they are heading to, so a frame transition does not
    // drag them across the screen (that read as fast strokes and fired ripples).
    const [tx0, ty0, tx1, ty1] = frame.to
    const fw = Math.max(1, (tx1 - tx0) * canvas.width)
    const fh = Math.max(1, (ty1 - ty0) * canvas.height)
    const dpr = cssPx()
    const minDim = Math.min(fw, fh)
    const key = frameKey()
    const sweep = sweepAt()
    return cursors.map((c, i) => {
      const s = (k: number) => seeded(60 + i * 13 + k)
      // Steady speed: about half the frame per second, at least 380 CSS px/s, swelling
      // gently but never dropping below ~85% of it. Fast enough that the wave behind each
      // cursor is strong and its dark ring reads clearly.
      const base = Math.max(minDim * 0.55, 380 * dpr)
      const speed = base * (1 + 0.15 * Math.sin(cursorClock * (0.3 + s(1) * 0.2) + s(2) * 6.283))
      // Smooth turning, different for each cursor.
      const turn =
        1.2 * Math.sin(cursorClock * (0.45 + s(3) * 0.3) + s(4) * 6.283) +
        0.7 * Math.sin(cursorClock * (1.1 + s(5) * 0.5) + s(6) * 6.283)
      c.heading += turn * dt
      // Curve away from the edges: within a margin, steer toward the middle, harder the
      // closer it gets.
      const px = c.x * fw
      const py = c.y * fh
      const margin = minDim * 0.16
      const edge = Math.min(px, fw - px, py, fh - py)
      if (edge < margin) {
        const toCentre = Math.atan2(fh / 2 - py, fw / 2 - px)
        const diff = Math.atan2(Math.sin(toCentre - c.heading), Math.cos(toCentre - c.heading))
        c.heading += diff * Math.min(1, (margin - edge) / margin) * 5 * dt
      }
      c.x = Math.min(1, Math.max(0, c.x + (Math.cos(c.heading) * speed * dt) / fw))
      c.y = Math.min(1, Math.max(0, c.y + (Math.sin(c.heading) * speed * dt) / fh))
      const u = tx0 + c.x * (tx1 - tx0)
      const v = ty0 + c.y * (ty1 - ty0)
      // A new frame (or a new cursor) starts a fresh segment instead of a long jump.
      const fresh = c.prevKey !== key || Number.isNaN(c.pu)
      const u0 = fresh ? u : c.pu
      const v0 = fresh ? v : c.pv
      c.prevKey = key
      c.pu = u
      c.pv = v
      const click = cursorClock >= c.nextClick
      if (click) {
        c.clicks += 1
        c.nextClick = cursorClock + 2 + seeded(80 + i * 17 + c.clicks) * 3
      }
      const speedN = clamp01(speed / (650 * speedScale))
      // Cursors push the water harder than a hand does, so their ripples show.
      let drive = Math.pow(speedN, 0.7) * (5 + params.strength * 9) * dt * 2.2
      if (click) drive += (0.85 + params.strength * 0.5) * 1.5
      if (reduceMotion) drive *= 0.5
      const vx = reduceMotion ? 0 : (Math.cos(c.heading) * speed) / canvas.width
      const vy = reduceMotion ? 0 : (Math.sin(c.heading) * speed) / canvas.height
      return {
        u0,
        v0,
        u1: u,
        v1: v,
        paint: click ? 0.55 : Math.min(0.55, 0.34 + speedN * 0.08),
        wave: (click ? 0.7 : 0.38) + params.strength * 0.2,
        drive,
        stir: reduceMotion ? 0 : 1,
        radius: 1,
        vx,
        vy,
        // Each cursor starts at its own place on the palette, so they paint in different colours.
        inkT: 0.2 + 0.68 * (sweep * 0.35 + u * 0.45 + v * 0.2) + i * 0.19,
      }
    })
  }

  /** A cursor's closed path for loops, measured in frame pixels so it can run at constant speed. */
  type LoopPath = { key: string; xs: Float32Array; ys: Float32Array; cum: Float32Array; len: number }
  const loopPaths: LoopPath[] = []
  const PATH_SAMPLES = 720

  /**
   * Cursor i's loop path at u (0..1): a Lissajous figure (1:2, 2:1 or 2:3) with a smaller
   * harmonic on each axis, so it turns smoothly, crosses itself, and keeps 14% clear of
   * every edge, like a free cursor curving away from them.
   */
  function loopCurve(i: number, u: number): [number, number] {
    const s = (k: number) => seeded(200 + i * 11 + k)
    const pairs: [number, number][] = [
      [1, 2],
      [2, 1],
      [2, 3],
      [3, 2],
    ]
    const [fx, fy] = pairs[Math.floor(s(0) * pairs.length) % pairs.length]
    const a = u * Math.PI * 2
    const tau = Math.PI * 2
    return [
      0.5 + 0.29 * Math.sin(fx * a + s(2) * tau) + 0.07 * Math.sin((fx + 2) * a + s(3) * tau),
      0.5 + 0.29 * Math.sin(fy * a + s(4) * tau) + 0.07 * Math.sin((fy + 2) * a + s(5) * tau),
    ]
  }

  function loopPath(i: number, fw: number, fh: number): LoopPath {
    const key = `${Math.round(fw)}x${Math.round(fh)}:${params.noiseSeed}`
    const have = loopPaths[i]
    if (have && have.key === key) return have
    const n = PATH_SAMPLES
    const xs = new Float32Array(n + 1)
    const ys = new Float32Array(n + 1)
    const cum = new Float32Array(n + 1)
    for (let k = 0; k <= n; k++) {
      const [x, y] = loopCurve(i, k / n)
      xs[k] = x
      ys[k] = y
      if (k > 0) cum[k] = cum[k - 1] + Math.hypot((x - xs[k - 1]) * fw, (y - ys[k - 1]) * fh)
    }
    const path = { key, xs, ys, cum, len: cum[n] }
    loopPaths[i] = path
    return path
  }

  /** The point a distance d (frame px, wrapped) along a path. */
  function pathAt(p: LoopPath, d: number): [number, number] {
    const t = ((d % p.len) + p.len) % p.len
    let lo = 0
    let hi = PATH_SAMPLES
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (p.cum[mid] <= t) lo = mid
      else hi = mid
    }
    const span = Math.max(1e-6, p.cum[hi] - p.cum[lo])
    const f = (t - p.cum[lo]) / span
    return [p.xs[lo] + (p.xs[hi] - p.xs[lo]) * f, p.ys[lo] + (p.ys[hi] - p.ys[lo]) * f]
  }

  /**
   * Looping cursors: each runs its closed path a whole number of times per loop, at a
   * constant speed close to a free cursor's, from its own staggered start, and clicks at
   * the same moments every loop. So every frame of the loop has cursors mid-stroke.
   */
  function loopCursors(dt: number): Stroke[] {
    const T = loopT()
    const phase = clockSeconds() / T
    const [tx0, ty0, tx1, ty1] = frame.to
    const fw = Math.max(1, (tx1 - tx0) * canvas.width)
    const fh = Math.max(1, (ty1 - ty0) * canvas.height)
    const dpr = cssPx()
    const minDim = Math.min(fw, fh)
    const target = Math.max(minDim * 0.55, 380 * dpr)
    const key = frameKey()
    const sweep = sweepAt()
    const n = cursors.length
    const clicksPerLoop = Math.max(1, Math.round(T / 3.5))
    return cursors.map((c, i) => {
      const path = loopPath(i, fw, fh)
      const laps = Math.max(1, Math.round((target * T) / path.len))
      const speed = (laps * path.len) / T
      const start = (i / n + seeded(260 + i * 5) * 0.25) * path.len
      const d = start + phase * laps * path.len
      const [x, y] = pathAt(path, d)
      const [ax, ay] = pathAt(path, d + 2 * dpr)
      c.heading = Math.atan2((ay - y) * fh, (ax - x) * fw)
      c.x = x
      c.y = y
      const u = tx0 + x * (tx1 - tx0)
      const v = ty0 + y * (ty1 - ty0)
      const fresh = c.prevKey !== key || Number.isNaN(c.pu)
      const u0 = fresh ? u : c.pu
      const v0 = fresh ? v : c.pv
      c.prevKey = key
      c.pu = u
      c.pv = v
      // Clicks at fixed points of the loop: crossed since last frame (across the wrap too).
      let click = false
      if (!Number.isNaN(c.lp)) {
        for (let j = 0; j < clicksPerLoop; j++) {
          const at = (j + seeded(300 + i * 7)) / clicksPerLoop
          const crossed = phase >= c.lp ? at > c.lp && at <= phase : at > c.lp || at <= phase
          if (crossed) click = true
        }
      }
      c.lp = phase
      const speedN = clamp01(speed / (650 * speedScale))
      let drive = Math.pow(speedN, 0.7) * (5 + params.strength * 9) * dt * 2.2
      if (click) drive += (0.85 + params.strength * 0.5) * 1.5
      if (reduceMotion) drive *= 0.5
      const vx = reduceMotion ? 0 : (Math.cos(c.heading) * speed) / canvas.width
      const vy = reduceMotion ? 0 : (Math.sin(c.heading) * speed) / canvas.height
      return {
        u0,
        v0,
        u1: u,
        v1: v,
        paint: click ? 0.55 : Math.min(0.55, 0.34 + speedN * 0.08),
        wave: (click ? 0.7 : 0.38) + params.strength * 0.2,
        drive,
        stir: reduceMotion ? 0 : 1,
        radius: 1,
        vx,
        vy,
        inkT: 0.2 + 0.68 * (sweep * 0.35 + u * 0.45 + v * 0.2) + i * 0.19,
      }
    })
  }

  function releasePointer(pointer: Pointer) {
    pointer.vx = 0
    pointer.vy = 0
    pointer.speed = 0
    pointer.travel = 0
    pointer.click = 0
    pointer.buttons = 0
    pointer.accel = 0
    pointer.primed = false
    pointer.movedAt = 0
    pointer.movedThisFrame = false
    pointer.hasPrev = false
  }

  function onLeave() {
    if (exporting) return
    recordPointer(0, 'leave')
    pointer.inside = false
    releasePointer(pointer)
  }

  /** Release every pointer: yours and any hands. Hands are forgotten. */
  function releaseAll() {
    releasePointer(pointer)
    pointer.inside = false
    extra.clear()
  }

  // ---- Takes: record, capture, and render frame by frame ---------------------------

  type Recording = Omit<Take, 'duration'> & { startedAt: number; lastParams: string }
  let recordingTake: Recording | null = null

  function recordPointer(id: number, kind: 'move' | 'down' | 'up' | 'leave', x = 0, y = 0) {
    const r = recordingTake
    if (!r) return
    const t = (performance.now() - r.startedAt) / 1000
    // Your own pointer's events carry no id, as before hands existed.
    const tag = id === 0 ? {} : { id }
    if (kind === 'up' || kind === 'leave') {
      r.events.push({ t, kind, ...tag })
      return
    }
    const u = (x / canvas.width - frameVec.x) / Math.max(1e-6, frameVec.z - frameVec.x)
    const v = (y / canvas.height - frameVec.y) / Math.max(1e-6, frameVec.w - frameVec.y)
    r.events.push({ t, kind, u, v, ...tag })
  }

  /** While recording, any change to the settings is noted with its time. */
  function noteParams() {
    const r = recordingTake
    if (!r) return
    const key = JSON.stringify(params)
    if (key === r.lastParams) return
    r.lastParams = key
    r.events.push({ t: (performance.now() - r.startedAt) / 1000, kind: 'params', params: JSON.parse(key) as Params })
  }

  /** Simulation buffer size for an aspect (long side 640), as resizeSim picks it. */
  function simSizeFor(aspect: number): [number, number] {
    const long = 640
    return aspect >= 1 ? [long, Math.max(64, Math.round(long / aspect))] : [Math.max(64, Math.round(long * aspect)), long]
  }

  /** Copy the frame's part of the simulation into buffers of its own, plus the CPU state. */
  function captureState(): SimState {
    const fx = frameVec.z - frameVec.x
    const fy = frameVec.w - frameVec.y
    const [w, h] = simSizeFor((fx * canvas.width) / Math.max(1, fy * canvas.height))
    const type = rtA.texture.type
    const state: SimState = {
      rt: makeTarget(w, h, type),
      pr: makeTarget(w, h, type),
      warp: makeTarget(w, h, type),
      cursors: cursors.map((c) => ({ ...c })),
      cursorClock,
      cursorSeed,
      idleFor: pointer.idleFor,
      stir: pointer.stir,
    }
    const map: ScreenMap = { scale: [fx, fy], offset: [frameVec.x, frameVec.y] }
    carry(rtA, state.rt, map)
    carry(prA, state.pr, map)
    carry(warpA, state.warp, map)
    return state
  }

  /** Put a captured state back, into the frame as it is now. */
  function loadState(state: SimState) {
    const fx = Math.max(1e-6, frameVec.z - frameVec.x)
    const fy = Math.max(1e-6, frameVec.w - frameVec.y)
    const map: ScreenMap = { scale: [1 / fx, 1 / fy], offset: [-frameVec.x / fx, -frameVec.y / fy] }
    carry(state.rt, rtA, map)
    carry(state.pr, prA, map)
    carry(state.warp, warpA, map)
    cursors.length = 0
    cursors.push(...state.cursors.map((c) => ({ ...c, prevKey: '' })))
    cursorClock = state.cursorClock
    cursorSeed = state.cursorSeed
    pointer.idleFor = state.idleFor
    pointer.stir = state.stir
  }

  function disposeState(state: SimState) {
    state.rt.dispose()
    state.pr.dispose()
    state.warp.dispose()
  }

  function beginTake(): Recording {
    const size = frameCss()
    return {
      start: captureState(),
      events: [],
      startParams: JSON.parse(JSON.stringify(params)) as Params,
      startNow: frameNow,
      frameCssW: size.width,
      frameCssH: size.height,
      liveDpr: cssPx(),
      startedAt: performance.now(),
      lastParams: JSON.stringify(params),
    }
  }

  function frameCss() {
    const [x0, y0, x1, y1] = frame.to
    return { width: (x1 - x0) * canvas.clientWidth, height: (y1 - y0) * canvas.clientHeight }
  }

  function applyEvent(e: TakeEvent, startNow: number) {
    if (e.kind === 'params') {
      copyParams(e.params, params)
      return
    }
    const p = pointerFor(e.id ?? 0)
    if (!('u' in e)) {
      // up or leave
      if (e.kind === 'leave') p.inside = false
      releasePointer(p)
      return
    }
    // Takes store frame-relative positions; while rendering, the frame fills the canvas.
    feedPointer(p, e.u * canvas.width, e.v * canvas.height, startNow + e.t * 1000, e.kind === 'down', e.kind === 'down' ? 1 : 0)
  }

  async function renderTake(take: Take, o: RenderOptions) {
    if (exporting) throw new Error('Already exporting.')
    exporting = true
    paused = true
    const live = captureState()
    const liveParams = JSON.parse(JSON.stringify(params)) as Params
    const liveFrame = { cur: frame.cur.slice() as typeof frame.cur, to: frame.to.slice() as typeof frame.to }
    const livePointer = { ...pointer }
    extra.clear()
    try {
      renderer.setPixelRatio(1)
      renderer.setSize(o.width, o.height, false)
      resizeSim(o.width, o.height)
      const full: typeof frame.cur = [0, 0, 1, 1, 0]
      frame.ease = null
      frame.from = full
      frame.to = full
      applyFrame(full)
      pxScale = o.height / Math.max(1, take.frameCssH)
      speedScale = pxScale / Math.max(0.5, take.liveDpr)
      copyParams(take.startParams, params)
      loadState(take.start)
      releaseAll()
      const count = Math.max(1, Math.round(take.duration * o.fps))
      const step = 1000 / o.fps
      // Every frame, settling and exported alike, is one step of the same fixed clock.
      const at = (k: number) => take.startNow + k * step
      lastTime = at(-1)
      let k = 0
      const period = Math.round(loopT() * o.fps)
      const settling = (o.settleSeconds ?? 0) > 0 && period > 0
      const share = settling ? 0.3 : 0
      if (settling) {
        const limit = Math.round((o.settleSeconds ?? 0) * o.fps)
        let last: Uint8ClampedArray | null = null
        let settled = false
        // Simulation only, except each loop boundary and the frame after it, drawn small
        // to compare: the boundary against the last boundary (exactly one loop apart),
        // and against its neighbour (an ordinary step). Settled once the loop's jump is
        // well inside an ordinary step.
        while (k < limit) {
          if (o.signal?.aborted) throw new DOMException('Export cancelled.', 'AbortError')
          const boundary = k % period === 0
          renderFrame(at(k), boundary)
          k += 1
          if (boundary) {
            const a = thumb()
            renderFrame(at(k), true)
            k += 1
            const b = thumb()
            if (last && thumbDiff(a, last) <= 0.35 * Math.max(thumbDiff(a, b), 0.5)) {
              settled = true
              break
            }
            last = a
          }
          if (k % 30 === 0) {
            o.onProgress?.(share * Math.min(1, k / limit))
            await new Promise((r) => setTimeout(r, 0))
          }
        }
        // One more second, drawn, so trails and the like are in place at the first frame.
        for (let j = 0; j < o.fps; j++) renderFrame(at(k++), true)
        o.onSettled?.({ seconds: k / o.fps, settled })
      }
      const first = k
      let next = 0
      for (let i = 0; i < count; i++) {
        if (o.signal?.aborted) throw new DOMException('Export cancelled.', 'AbortError')
        const t = i / o.fps
        while (next < take.events.length && take.events[next].t <= t) applyEvent(take.events[next++], take.startNow)
        renderFrame(at(first + i))
        // Straight after the draw: the drawing buffer is not preserved past this task.
        await o.onFrame(canvas, i, Math.round(t * 1e6))
        o.onProgress?.(share + (1 - share) * ((i + 1) / count))
        // Let the page breathe (progress, cancel) without stalling the render.
        if (i % 2 === 1) await new Promise((r) => setTimeout(r, 0))
      }
    } finally {
      pxScale = null
      speedScale = 1
      copyParams(liveParams, params)
      exporting = false
      applyView()
      frame.ease = null
      frame.from = liveFrame.to
      frame.to = liveFrame.to
      applyFrame(liveFrame.cur)
      loadState(live)
      disposeState(live)
      Object.assign(pointer, livePointer)
      releaseAll()
      lastTime = performance.now()
      paused = false
    }
  }

  const thumbCanvas = document.createElement('canvas')
  thumbCanvas.width = 64
  thumbCanvas.height = 40
  const thumbCtx = thumbCanvas.getContext('2d', { willReadFrequently: true })

  /** The frame just drawn, tiny, for comparing (read in the same task as the draw). */
  function thumb(): Uint8ClampedArray {
    if (!thumbCtx) return new Uint8ClampedArray(4)
    thumbCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height)
    return thumbCtx.getImageData(0, 0, thumbCanvas.width, thumbCanvas.height).data
  }

  function thumbDiff(a: Uint8ClampedArray, b: Uint8ClampedArray) {
    let sum = 0
    for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
    return sum / ((a.length / 4) * 3)
  }

  /** Only the frame paints: the surround, the panel and anything else count as outside. */
  const overCanvas = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect()
    const u = (event.clientX - rect.left) / Math.max(1, rect.width)
    const v = (rect.bottom - event.clientY) / Math.max(1, rect.height)
    return u >= frameVec.x && u <= frameVec.z && v >= frameVec.y && v <= frameVec.w
  }
  const pointerDown = (event: PointerEvent) => {
    if (!overCanvas(event)) return
    onPointer(event, true)
  }
  const pointerMove = (event: PointerEvent) => {
    if (!overCanvas(event)) {
      onLeave()
      return
    }
    onPointer(event, false)
  }
  const pointerUp = () => {
    if (exporting) return
    recordPointer(0, 'up')
    releasePointer(pointer)
  }
  const blockTouch = (event: TouchEvent) => {
    if (event.cancelable) event.preventDefault()
  }
  window.addEventListener('pointerdown', pointerDown)
  window.addEventListener('pointermove', pointerMove)
  window.addEventListener('pointerup', pointerUp)
  window.addEventListener('pointercancel', pointerUp)
  window.addEventListener('pointerleave', onLeave)
  canvas.addEventListener('touchstart', blockTouch, { passive: false })
  canvas.addEventListener('touchmove', blockTouch, { passive: false })
  canvas.addEventListener('touchend', pointerUp)
  canvas.addEventListener('touchcancel', pointerUp)
  const onResize = () => {
    if (exporting) return
    applyView()
  }
  window.addEventListener('resize', onResize)
  document.addEventListener('fullscreenchange', onResize)
  const observer = new ResizeObserver(onResize)
  observer.observe(canvas)
  applyView()
  requestAnimationFrame(loop)

  function clearMedia() {
    if (mediaVideo) {
      mediaVideo.pause()
      mediaVideo.removeAttribute('src')
      mediaVideo.load()
      mediaVideo = null
    }
    if (mediaTex) {
      mediaTex.dispose()
      mediaTex = null
    }
    if (mediaUrl) {
      URL.revokeObjectURL(mediaUrl)
      mediaUrl = null
    }
    viewUniforms.uMedia.value = dummyMedia
    viewUniforms.uHasMedia.value = 0
    viewUniforms.uMediaSize.value.set(1, 1)
    params.mediaName = 'none'
  }

  async function setMedia(file: File) {
    clearMedia()
    const url = URL.createObjectURL(file)
    mediaUrl = url
    params.mediaName = file.name
    if (file.type.startsWith('video/')) {
      const video = document.createElement('video')
      video.src = url
      video.loop = true
      video.muted = true
      video.playsInline = true
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve()
        video.onerror = () => reject(new Error('Could not read that video.'))
      })
      await video.play()
      mediaVideo = video
      const tex = new VideoTexture(video)
      tex.colorSpace = NoColorSpace
      tex.minFilter = LinearFilter
      tex.magFilter = LinearFilter
      mediaTex = tex
      viewUniforms.uMedia.value = tex
      viewUniforms.uMediaSize.value.set(video.videoWidth || 1, video.videoHeight || 1)
      viewUniforms.uHasMedia.value = 1
      return
    }
    const img = new Image()
    img.src = url
    await img.decode()
    const imageTex = new Texture(img)
    imageTex.colorSpace = NoColorSpace
    imageTex.needsUpdate = true
    imageTex.minFilter = LinearFilter
    imageTex.magFilter = LinearFilter
    mediaTex = imageTex
    viewUniforms.uMedia.value = imageTex
    viewUniforms.uMediaSize.value.set(img.naturalWidth || 1, img.naturalHeight || 1)
    viewUniforms.uHasMedia.value = 1
  }

  const engine: Engine = {
    canvas,
    dispose() {
      disposed = true
      if (recordingTake) disposeState(recordingTake.start)
      recordingTake = null
      window.removeEventListener('pointerdown', pointerDown)
      window.removeEventListener('pointermove', pointerMove)
      window.removeEventListener('pointerup', pointerUp)
      window.removeEventListener('pointercancel', pointerUp)
      window.removeEventListener('pointerleave', onLeave)
      canvas.removeEventListener('touchstart', blockTouch)
      canvas.removeEventListener('touchmove', blockTouch)
      canvas.removeEventListener('touchend', pointerUp)
      canvas.removeEventListener('touchcancel', pointerUp)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('fullscreenchange', onResize)
      observer.disconnect()
      motionQuery?.removeEventListener('change', onMotionPref)
      clearMedia()
      atlas.dispose()
      rtA.dispose()
      rtB.dispose()
      prA.dispose()
      prB.dispose()
      warpA.dispose()
      warpB.dispose()
      cellRt.dispose()
      cellMat.dispose()
      coverageRt.dispose()
      coverageMat.dispose()
      copyMat.dispose()
      disposeFx()
      composeMat.dispose()
      finishMat.dispose()
      prefilterMat.dispose()
      downMat.dispose()
      upMat.dispose()
      warpMat.dispose()
      presMat.dispose()
      dummyMedia.dispose()
      geometry.dispose()
      simMat.dispose()
      viewMat.dispose()
      renderer.dispose()
    },
    setMedia,
    clearMedia,
    clearFluid() {
      clearTarget(rtA)
      clearTarget(rtB)
      clearTarget(prA)
      clearTarget(prB)
      clearTarget(warpA)
      clearTarget(warpB)
      pointer.idleFor = 1
    },
    startTake() {
      if (recordingTake || exporting) return
      recordingTake = beginTake()
    },
    stopTake(maxSeconds) {
      const r = recordingTake
      if (!r) return null
      recordingTake = null
      const { startedAt, lastParams, ...rest } = r
      void lastParams
      const elapsed = (performance.now() - startedAt) / 1000
      return { ...rest, duration: Math.max(1 / 60, maxSeconds ? Math.min(elapsed, maxSeconds) : elapsed) }
    },
    clipTake(seconds) {
      const { startedAt, lastParams, ...rest } = beginTake()
      void startedAt
      void lastParams
      return { ...rest, duration: seconds }
    },
    disposeTake(take) {
      disposeState(take.start)
    },
    frameSize: () => frameCss(),
    renderTake,
    setFrame(rect, framed, motion) {
      const cw = Math.max(1, canvas.clientWidth)
      const ch = Math.max(1, canvas.clientHeight)
      const to: [number, number, number, number, number] = [
        rect.left / cw,
        1 - (rect.top + rect.height) / ch,
        (rect.left + rect.width) / cw,
        1 - rect.top / ch,
        framed ? 1 : 0,
      ]
      if (!motion || motion.duration <= 0 || reduceMotion) {
        frame.from = to
        frame.to = to
        frame.ease = null
        applyFrame(to)
        return
      }
      // Retarget from wherever the frame is right now. If it is already moving, start the
      // new move at the speed it has: restarting from the curve's gentle run-up made
      // rapid ratio changes stall, then surge.
      const now = performance.now()
      const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3])
      let s = 0
      if (frame.ease) {
        const k = Math.min(1, Math.max(0, (now - frame.t0) / Math.max(1, frame.duration)))
        const speed = (dist(frame.to, frame.from) * slope(frame.ease, k)) / Math.max(1, frame.duration)
        s = matchPhase(motion.ease, speed, dist(to, frame.cur), motion.duration)
      }
      frame.from = frame.cur.slice() as typeof frame.cur
      frame.to = to
      frame.t0 = now
      frame.duration = motion.duration * (1 - s)
      frame.ease = s > 0 ? fromPhase(motion.ease, s) : motion.ease
    },
    snapshotFrame() {
      paused = true
      renderFrame(performance.now())
      const sx = Math.round(frameVec.x * canvas.width)
      const sw = Math.max(1, Math.round((frameVec.z - frameVec.x) * canvas.width))
      const sy = Math.round((1 - frameVec.w) * canvas.height)
      const sh = Math.max(1, Math.round((frameVec.w - frameVec.y) * canvas.height))
      const out = document.createElement('canvas')
      out.width = sw
      out.height = sh
      const ctx = out.getContext('2d')
      // Copy in the same task as the render: the drawing buffer is not preserved.
      ctx?.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh)
      paused = false
      if (!ctx) return Promise.reject(new Error('Could not export PNG.'))
      return new Promise((resolve, reject) => {
        out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not export PNG.'))), 'image/png')
      })
    },
    setFpsListener(fn) {
      fpsListener = fn
    },
    feedExtra(id, at) {
      if (exporting || id < 1) return
      const p = pointerFor(id)
      if (!at) {
        if (!p.inside && !p.primed) return
        recordPointer(id, 'leave')
        p.inside = false
        releasePointer(p)
        return
      }
      const x = (frameVec.x + at.u * (frameVec.z - frameVec.x)) * canvas.width
      const y = (frameVec.y + (1 - at.v) * (frameVec.w - frameVec.y)) * canvas.height
      const click = at.click === true
      recordPointer(id, click ? 'down' : 'move', x, y)
      feedPointer(p, x, y, performance.now(), click, click ? 1 : 0)
    },
    coverage() {
      if (simType === FloatType) {
        const px = new Float32Array(4)
        renderer.readRenderTargetPixels(coverageRt, 0, 0, 1, 1, px)
        return px[0]
      }
      const px = new Uint8Array(4)
      renderer.readRenderTargetPixels(coverageRt, 0, 0, 1, 1, px)
      return px[0] / 255
    },
  }

  return engine
}

/** Colour at t (0..1) along a palette, interpolated in sRGB between its stops. */
/** Colour and opacity at t (0..1) along a list of stops, interpolated between them. */
function samplePalette(colors: string[], t: number): [number, number, number, number] {
  if (colors.length === 1) colors = [colors[0], colors[0]]
  const x = Math.min(1, Math.max(0, t)) * (colors.length - 1)
  const i = Math.min(colors.length - 2, Math.floor(x))
  const f = x - i
  const a = colorToRgb(colors[i])
  const b = colorToRgb(colors[i + 1])
  const aa = hexAlpha(colors[i])
  const ba = hexAlpha(colors[i + 1])
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, aa + (ba - aa) * f]
}

/** Opacity from an 8-digit hex ("#rrggbbaa"); 1 for any other colour. */
function hexAlpha(color: string): number {
  const h = color.trim().replace('#', '')
  if (h.length !== 8) return 1
  const v = Number.parseInt(h.slice(6), 16)
  return Number.isNaN(v) ? 1 : v / 255
}

function clamp01(n: number) {
  return Math.min(1, Math.max(0, n))
}

