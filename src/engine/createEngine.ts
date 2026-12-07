import {
  ClampToEdgeWrapping,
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
import { download, stamp } from '../lib/download.ts'
import { PALETTES, type Params } from '../params.ts'
import { srgbToOklab } from '../lib/color.ts'
import { GlyphAtlas, SLOT_COUNT, SYMBOL_BASE, SYMBOL_COUNT } from './glyphAtlas.ts'
import { CELL_FRAG, COPY_FRAG, COVERAGE_FRAG, DISPLAY_FRAG, PRESENCE_FRAG, SIM_FRAG, VERT, WARP_FRAG } from './shaders.ts'

export type Engine = {
  canvas: HTMLCanvasElement
  readonly recording: boolean
  dispose: () => void
  setMedia: (file: File) => Promise<void>
  clearMedia: () => void
  clearFluid: () => void
  snapshot: (width: number, height: number) => Promise<Blob>
  startRecording: (
    width: number,
    height: number,
    seconds: number,
    onTick: (secondsLeft: number) => void,
  ) => Promise<void>
  stopRecording: () => void
  setFpsListener: (fn: (fps: number) => void) => void
  /**
   * Where the piece shows, in CSS pixels from the canvas's top left, and whether it is a
   * fixed ratio on a surround. With motion, the frame eases there from wherever it is now.
   */
  setFrame: (rect: FrameRect, framed: boolean, motion?: FrameMotion) => void
  /** A PNG of just the frame, at device resolution. */
  snapshotFrame: () => Promise<Blob>
}

export type FrameRect = { left: number; top: number; width: number; height: number }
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

export function exportSize(preset: Params['exportPreset'], canvas: HTMLCanvasElement): { w: number; h: number } {
  if (preset === '1920x1080') return { w: 1920, h: 1080 }
  if (preset === '1080x1920') return { w: 1080, h: 1920 }
  if (preset === '1080x1080') return { w: 1080, h: 1080 }
  if (preset === '1280x720') return { w: 1280, h: 720 }
  return { w: Math.max(2, canvas.width), h: Math.max(2, canvas.height) }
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
    uPointer: { value: new Vector2(0.5, 0.5) },
    uRadius: { value: 0.02 },
    uColorImpulse: { value: 0 },
    uActive: { value: 0 },
    uDt: { value: 1 / 120 },
    uC2: { value: 40000 },
    uDamp: { value: 3.2 },
    uBlur: { value: 0.045 },
    uVel: { value: new Vector2() },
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
    uPointer: { value: new Vector2(0.5, 0.5) },
    uResolution: { value: new Vector2(1, 1) },
    uTexel: { value: new Vector2(1 / 480, 1 / 270) },
    uDt: { value: 1 / 60 },
    uLifeDt: { value: 1 / 60 },
    uPersist: { value: 32 },
    uRadius: { value: 0.04 },
    uPaint: { value: 0 },
    uWaveGain: { value: 0.45 },
    uSeed: { value: 1 },
    uTime: { value: 0 },
    uDrag: { value: new Vector2() },
    uPrevPointer: { value: new Vector2(0.5, 0.5) },
    uStir: { value: 0 },
    uCoverage: { value: null as TextureType | null },
    /** Share of the screen that may be lit before new paint thins out. */
    uBudget: { value: 0.5 },
    /** Tile size in canvas pixels: how far the rim-inward death looks around. */
    uTilePx: { value: 18 },
    uInk: { value: new Vector3(0.6, 0.0, 0.0) },
    uCrestInk: { value: new Vector3(0.7, 0.05, -0.02) },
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
  let idleFor = 1
  /** 0..1: how much the cursor still pushes nearby tiles. Eases out once it stops. */
  let stir = 0
  /** Pointer position (0..1) at the end of the last frame, for the swept segment. */
  let prevU = 0.5
  let prevV = 0.5
  let hasPrev = false

  const motionQuery =
    typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
  let reduceMotion = motionQuery?.matches ?? false
  const onMotionPref = (event: MediaQueryListEvent) => {
    reduceMotion = event.matches
  }
  motionQuery?.addEventListener('change', onMotionPref)

  const pointer = {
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
  }
  let mediaTex: TextureType | null = null
  let mediaVideo: HTMLVideoElement | null = null
  let mediaUrl: string | null = null
  let disposed = false
  let paused = false
  let recording = false
  let recorder: MediaRecorder | null = null
  let afterRender: (() => void) | null = null
  let fpsListener: (fps: number) => void = () => {}
  let frames = 0
  let fpsStamp = performance.now()
  let lastTime = performance.now()
  const t0 = performance.now()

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

  function applyExportSize(width: number, height: number) {
    renderer.setPixelRatio(1)
    renderer.setSize(width, height, false)
    resizeSim(width, height)
  }

  function updateGrid(viewW: number, viewH: number) {
    const dpr = viewW / Math.max(1, canvas.clientWidth || viewW)
    const tile = Math.max(4, params.tileSize * dpr)
    viewUniforms.uTile.value = tile
    viewUniforms.uOrigin.value.set(0, 0)
    viewUniforms.uGridSize.value.set(viewW, viewH)
    resizeCells(viewW, viewH, tile)
  }

  function updateUniforms(now: number) {
    const viewW = canvas.width
    const viewH = canvas.height
    const dpr = viewW / Math.max(1, canvas.clientWidth || viewW)
    updateGrid(viewW, viewH)
    atlas.sync()
    viewUniforms.uResolution.value.set(viewW, viewH)
    viewUniforms.uTime.value = (now - t0) / 1000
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

  function stepFluid(dt: number, u0: number, v0: number, u1: number, v1: number) {
    pointer.speed *= Math.pow(0.5, dt / 0.22)
    if (pointer.speed < 30) pointer.speed = 0
    const smooth = clamp01(params.smoothness)
    const waveSpeed = 210 + params.speed * 55
    // Edges reflect now instead of absorbing, so damping carries all the settling:
    // a ripple bounces off the frame once or twice, then calms to zero.
    simUniforms.uDamp.value = 1.25 + (1 - smooth) * 0.8
    simUniforms.uC2.value = waveSpeed * waveSpeed
    simUniforms.uBlur.value = 0.045
    simUniforms.uRadius.value = 0.016 + smooth * 0.008
    simUniforms.uVel.value.set(pointer.vx, pointer.vy)
    simUniforms.uTime.value = (performance.now() - t0) / 1000
    simUniforms.uResolution.value.set(canvas.width, canvas.height)
    simUniforms.uTexel.value.set(1 / simW, 1 / simH)

    let drive = 0
    if (pointer.inside && pointer.speed > 40) {
      const speedN = clamp01(pointer.speed / 650)
      drive += Math.pow(speedN, 0.7) * (5 + params.strength * 9) * dt * 1.4
    }
    if (pointer.click > 0) drive += (0.85 + params.strength * 0.5) * 1.3
    if (reduceMotion) drive *= 0.5

    // The wave is only stable at small steps, so a long frame takes several. Cap the
    // simulated time per frame: after a hitch the wave runs a touch slow for one frame
    // instead of spending 80 passes catching up, which made the next frame slow too.
    const maxStep = 1 / 400
    const maxSteps = 16
    const simTime = Math.min(Math.max(dt, maxStep), maxStep * maxSteps)
    const steps = Math.max(1, Math.ceil(simTime / maxStep - 1e-6))
    const step = simTime / steps
    const active = drive > 0.0005 ? 1 : 0
    for (let i = 0; i < steps; i++) {
      // Spread the impulse along the path the pointer swept this frame.
      const f = (i + 1) / steps
      simUniforms.uPointer.value.set(u0 + (u1 - u0) * f, v0 + (v1 - v0) * f)
      simUniforms.uDt.value = step
      simUniforms.uColorImpulse.value = drive / steps
      simUniforms.uActive.value = active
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

  function stepPresence(dt: number, lifeDt: number, u0: number, v0: number, u: number, v: number) {
    // Moving means a real move in the last few frames, faster than ~120 CSS px/s.
    // Measured per second, not per frame, so 60 Hz and 120 Hz screens agree.
    const dpr = canvas.width / Math.max(1, canvas.clientWidth || canvas.width)
    const recent = pointer.movedThisFrame || performance.now() - pointer.movedAt < 45
    const moving = pointer.inside && recent && pointer.speed / Math.max(dpr, 0.5) > 120
    const clicking = pointer.click > 0
    const burst = moving && idleFor > 0.35 ? 1 : 0
    if (!moving && !clicking) idleFor += dt
    else idleFor = 0
    const speedN = clamp01(pointer.speed / 650)
    const accelN = clamp01(pointer.accel / 9000)
    let paint = 0
    let wave = 0
    if (moving) {
      paint = Math.min(0.55, 0.34 + accelN * 0.1 + speedN * 0.08)
      if (clicking) paint = Math.max(paint, 0.55)
      if (burst) paint = Math.min(0.5, paint * 1.45)
      wave = (clicking ? 0.7 : 0.38) + params.strength * 0.2
    }
    presUniforms.uDt.value = dt
    presUniforms.uLifeDt.value = lifeDt
    presUniforms.uPersist.value = 16 + params.persistence * 44
    presUniforms.uTilePx.value = viewUniforms.uTile.value
    presUniforms.uRadius.value = (0.04 + params.reveal * 0.09) * (burst ? 1.5 : 1) * 1.15
    presUniforms.uPaint.value = paint
    presUniforms.uWaveGain.value = wave
    presUniforms.uDrag.value.set(moving && !reduceMotion ? pointer.vx : 0, moving && !reduceMotion ? pointer.vy : 0)
    // The cursor's push on nearby tiles comes in fast and eases out over ~120 ms once
    // the pointer stops, leaves, or the finger lifts, so a still pointer never stirs.
    const stirTarget = (moving || clicking) && !reduceMotion ? 1 : 0
    const tau = stirTarget > stir ? 0.03 : 0.12
    stir += (stirTarget - stir) * (1 - Math.exp(-dt / tau))
    if (stir < 0.001) stir = 0
    presUniforms.uStir.value = stir
    presUniforms.uSeed.value = params.noiseSeed
    presUniforms.uTime.value = (performance.now() - t0) / 1000
    presUniforms.uTexel.value.set(1 / simW, 1 / simH)
    presUniforms.uResolution.value.set(canvas.width, canvas.height)
    const seconds = (performance.now() - t0) / 1000
    const sweep = Math.sin(seconds * 0.35) * 0.5 + 0.5
    const inkT = 0.2 + 0.68 * (sweep * 0.35 + u * 0.45 + v * 0.2)
    writeInk(presUniforms.uInk.value, inkT)
    writeInk(presUniforms.uCrestInk.value, inkT + 0.14)
    presUniforms.uPointer.value.set(u, v)
    presUniforms.uPrevPointer.value.set(u0, v0)
    presUniforms.uFluid.value = rtA.texture
    presUniforms.uPresence.value = prA.texture
    renderer.setRenderTarget(prB)
    renderer.render(presScene, camera)
    const swap = prA
    prA = prB
    prB = swap
    renderer.setRenderTarget(null)
    viewUniforms.uPresence.value = prA.texture
    pointer.click = 0
    pointer.travel = 0
    pointer.movedThisFrame = false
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
    viewUniforms.uPx.value = canvas.width / Math.max(1, canvas.clientWidth)
    if (!frame.ease) return
    const k = Math.min(1, (now - frame.t0) / Math.max(1, frame.duration))
    const e = frame.ease(k)
    applyFrame(frame.from.map((a, i) => a + (frame.to[i] - a) * e) as typeof frame.cur)
    if (k >= 1) frame.ease = null
  }

  function renderFrame(now: number) {
    const rawDt = Math.max(0.001, (now - lastTime) / 1000)
    const dt = Math.min(0.2, rawDt)
    const lifeDt = Math.min(0.5, rawDt)
    lastTime = now
    if (canvas.width < 2 || canvas.height < 2) return
    updateUniforms(now)
    stepFrame(now)
    driveAuto(now, dt)
    settleVelocity(now, dt)
    const u = pointer.x / canvas.width
    const v = pointer.y / canvas.height
    const u0 = hasPrev ? prevU : u
    const v0 = hasPrev ? prevV : v
    stepFluid(dt, u0, v0, u, v)
    stepWarp(lifeDt)
    stepPresence(dt, lifeDt, u0, v0, u, v)
    stepCoverage()
    stepCells()
    prevU = u
    prevV = v
    hasPrev = pointer.inside && pointer.primed
    renderer.setRenderTarget(null)
    renderer.render(viewScene, camera)
    afterRender?.()
    frames += 1
    if (now - fpsStamp > 500) {
      fpsListener((frames * 1000) / (now - fpsStamp))
      frames = 0
      fpsStamp = now
    }
  }

  /** Once the pointer has stopped, let its velocity fall to zero instead of keeping the last value. */
  function settleVelocity(now: number, dt: number) {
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
    if (target?.closest('button, input, select, textarea, [data-ui], [class*="leva-"]')) return
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / Math.max(1, rect.width)
    const scaleY = canvas.height / Math.max(1, rect.height)
    const x = (event.clientX - rect.left) * scaleX
    const y = (rect.bottom - event.clientY) * scaleY
    const now = performance.now()
    userAt = now
    if (autoOn) {
      // The person takes over from auto mode: start a fresh stroke where they are.
      autoOn = false
      releasePointer()
    }
    feedPointer(x, y, now, click, event.buttons)
  }

  /** One pointer sample in canvas pixels, from a real event or from auto mode. */
  function feedPointer(x: number, y: number, now: number, click: boolean, buttons: number) {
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

  // Auto mode: a virtual pointer wanders on a smooth, seed-shaped path, forever. Its
  // pace rises and falls but never stops, so the piece keeps flowing, and it clicks now
  // and then. It feeds the same input path as a real pointer, so everything behaves alike.
  // Any real input takes over; auto resumes after a short idle.
  const AUTO_IDLE_MS = 1200
  let userAt = -Infinity
  let autoOn = false
  let autoPath = 0
  let autoReal = 0
  let autoNextClick = 0
  let autoClicks = 0
  function seeded(k: number) {
    const x = Math.sin(params.noiseSeed * 12.9898 + k * 78.233) * 43758.5453
    return x - Math.floor(x)
  }
  function driveAuto(now: number, dt: number) {
    const want = params.auto && now - userAt > AUTO_IDLE_MS && !document.hidden
    if (!want) {
      if (autoOn) {
        autoOn = false
        onLeave()
      }
      return
    }
    if (!autoOn) {
      autoOn = true
      releasePointer()
      autoNextClick = autoReal + 1.5
    }
    autoReal += dt
    // Always between about 0.35 and 1.25: slower and faster passes, never a halt.
    const pace =
      0.8 + 0.3 * Math.sin(autoReal * 0.23 + seeded(1) * 6.283) + 0.15 * Math.sin(autoReal * 0.61 + seeded(2) * 6.283)
    autoPath += dt * pace
    const t = autoPath
    const u =
      0.5 +
      0.34 * Math.sin(t * (0.9 + seeded(3) * 0.5) + seeded(4) * 6.283) +
      0.1 * Math.sin(t * (2.1 + seeded(5)) + seeded(6) * 6.283)
    const v =
      0.5 +
      0.32 * Math.sin(t * (0.7 + seeded(7) * 0.5) + seeded(8) * 6.283) +
      0.1 * Math.sin(t * (1.7 + seeded(9)) + seeded(10) * 6.283)
    let click = false
    if (autoReal >= autoNextClick && pace > 0.3) {
      click = true
      autoClicks += 1
      autoNextClick = autoReal + 3 + seeded(20 + autoClicks) * 5
    }
    // The path runs inside the frame it is heading to, so a frame transition does not
    // drag the virtual pointer along (that read as a fast stroke and fired ripples).
    const [tx0, ty0, tx1, ty1] = frame.to
    const fx = tx0 + u * (tx1 - tx0)
    const fy = ty0 + v * (ty1 - ty0)
    feedPointer(fx * canvas.width, fy * canvas.height, now, click, 0)
  }

  function releasePointer() {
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
    hasPrev = false
  }

  function onLeave() {
    pointer.inside = false
    releasePointer()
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
  const pointerUp = () => releasePointer()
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
    if (recording || paused) return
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

  function stopRecording() {
    afterRender = null
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    recorder = null
    if (recording) {
      recording = false
      applyView()
    }
  }

  const engine: Engine = {
    canvas,
    get recording() {
      return recording
    },
    dispose() {
      disposed = true
      stopRecording()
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
      idleFor = 1
    },
    snapshot(width, height) {
      paused = true
      applyExportSize(width, height)
      renderFrame(performance.now())
      const out = document.createElement('canvas')
      out.width = width
      out.height = height
      const ctx = out.getContext('2d')
      if (!ctx) {
        paused = false
        applyView()
        return Promise.reject(new Error('Could not export PNG.'))
      }
      ctx.drawImage(canvas, 0, 0)
      applyView()
      paused = false
      return new Promise((resolve, reject) => {
        out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not export PNG.'))), 'image/png')
      })
    },
    startRecording(width, height, seconds, onTick) {
      if (recording) stopRecording()
      applyExportSize(width, height)
      recording = true
      const out = document.createElement('canvas')
      out.width = width
      out.height = height
      const ctx = out.getContext('2d')
      if (!ctx || typeof out.captureStream !== 'function') {
        recording = false
        applyView()
        return Promise.reject(new Error('This browser cannot record the canvas.'))
      }
      const mime = pickMime()
      const stream = out.captureStream(60)
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 12_000_000 } : undefined)
      const chunks: Blob[] = []
      rec.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      }
      const done = new Promise<void>((resolve, reject) => {
        rec.onstop = () => {
          const type = (mime || 'video/webm').split(';')[0] || 'video/webm'
          const ext = type.includes('mp4') ? 'mp4' : 'webm'
          download(new Blob(chunks, { type }), `field-${stamp()}.${ext}`)
          resolve()
        }
        rec.onerror = () => reject(new Error('Recording failed.'))
      })
      rec.start(250)
      recorder = rec
      const started = performance.now()
      let shown = -1
      afterRender = () => {
        ctx.drawImage(canvas, 0, 0)
        const left = Math.max(0, seconds - (performance.now() - started) / 1000)
        const bucket = Math.ceil(left * 10) / 10
        if (bucket !== shown) {
          shown = bucket
          onTick(left)
        }
        if (left <= 0) stopRecording()
      }
      return done
    },
    stopRecording,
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

function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  const types = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]
  return types.find((type) => MediaRecorder.isTypeSupported(type)) ?? ''
}
