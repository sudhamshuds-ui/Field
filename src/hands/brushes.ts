import { OneEuro } from './oneEuro.ts'
import type { Point, SeenHand, TrackerFrame } from './tracker.ts'

/**
 * The reach box: the part of the (mirrored) camera picture that maps onto the whole
 * frame, as fractions of the picture. Your hand can't comfortably reach the camera's
 * edges, so a box in the middle covers the frame. With h null the box keeps the frame's
 * shape, so a hand moving 1 cm sideways or 1 cm up moves the brush the same distance.
 */
export type Reach = { cx: number; cy: number; w: number; h: number | null }

export const DEFAULT_REACH: Reach = { cx: 0.5, cy: 0.5, w: 0.6, h: null }

/** What a brush is doing: painting (open hand or pointing) or lifted (a fist). */
export type Pose = 'paint' | 'lift'

/** A hand's brush as it shows on screen this frame, in frame coordinates (0..1, y down). */
export type BrushView = {
  id: number
  u: number
  v: number
  pose: Pose
  pinching: boolean
  /** performance.now() of the last pinch, for the dot's flash. */
  pinchedAt: number
}

export type Geometry = {
  /** The frame's size in CSS pixels. */
  frameW: number
  frameH: number
  /** Camera picture width / height. */
  videoAspect: number
  reach: Reach
}

/** Feed a hand to the engine: a frame position, or null to lift it. */
export type Feed = (id: number, at: { u: number; v: number; click?: boolean } | null) => void

// MediaPipe landmark indices.
const WRIST = 0
const THUMB_TIP = 4
const INDEX_PIP = 6
const INDEX_TIP = 8
const MIDDLE_MCP = 9
const FINGERS: [pip: number, tip: number][] = [
  [10, 12],
  [14, 16],
  [18, 20],
]

/**
 * A hand missing from this many camera frames in a row has left: its brush lifts and its
 * dot goes. Counted in frames, not time, so a slow camera or computer never drops a hand
 * that is still there.
 */
const LOST_FRAMES = 4
/** No camera frame at all for this long (the camera stalled): every hand has left. */
const STALL_MS = 1200
/** Pinch: thumb and index tips closer than this share of the hand's size... */
const PINCH_IN = 0.3
/** ...and apart again past this (the gap stops a pinch flickering on and off). */
const PINCH_OUT = 0.45
/** A pose change needs this many camera frames in a row, so a stray frame never lifts the brush. */
const POSE_FRAMES = 3
/** A pinch needs this many frames in a row: the model sometimes returns one garbled frame. */
const PINCH_FRAMES = 2
/**
 * A fingertip that jumps further than this (share of the camera picture) in one frame is
 * held back a frame: if the next frame agrees, the hand really moved; if not, it was a
 * garbled frame and is ignored.
 */
const JUMP = 0.1
/** Further than this from every brush, a hand is a new stroke. */
const MATCH = 0.35
/** Around a pinch the fingertip jumps toward the thumb; the brush holds still meanwhile. */
const PINCH_HOLD_MS = 140
/** Between camera frames the brush glides toward the newest position over about this long. */
const GLIDE_S = 0.035

type HandState = {
  id: number
  fx: OneEuro
  fy: OneEuro
  /** Newest filtered position, frame CSS px. */
  tx: number
  ty: number
  /** Where the brush shows now (gliding toward tx, ty), frame CSS px. */
  sx: number
  sy: number
  /** Recent filtered positions, for placing a pinch where the finger was before it moved. */
  trail: { t: number; x: number; y: number }[]
  holdUntil: number
  hx: number
  hy: number
  pose: Pose
  poseVotes: number
  pinching: boolean
  pinchVotes: number
  pinchedAt: number
  clickPending: boolean
  /** A big jump waiting for the next frame to confirm it. */
  suspect: Point | null
  seenAt: number
  /** Camera frames in a row this hand was missing from. */
  missed: number
  /** The last position handed to the engine, or null while lifted. */
  fed: { x: number; y: number } | null
  /** Index fingertip in the mirrored camera picture, for calibrating. */
  raw: Point
}

/**
 * Turns camera frames into brushes: which hand is which, where each points, whether it
 * paints or is lifted, and when it pinches. Camera frames come at 30 to 60 a second;
 * tick() runs every screen frame and glides between them, so strokes stay smooth.
 */
export class Brushes {
  private hands = new Map<number, HandState>()
  private lastTick = performance.now()
  /** While calibrating, hands are followed but never paint. */
  paused = false
  /** Called on every pinch, with the index fingertip in the mirrored camera picture. */
  onPinch: ((raw: Point) => void) | null = null

  private feed: Feed
  private geometry: () => Geometry

  constructor(feed: Feed, geometry: () => Geometry) {
    this.feed = feed
    this.geometry = geometry
  }

  see(frame: TrackerFrame) {
    const geo = this.geometry()
    const assigned = this.assign(distinct(frame.hands, geo.videoAspect))
    const seen = new Set<number>()
    for (const [hand, id] of assigned) {
      this.update(id, hand, frame.time, geo)
      seen.add(id)
    }
    for (const h of [...this.hands.values()]) {
      if (seen.has(h.id)) continue
      if (++h.missed >= LOST_FRAMES) this.drop(h.id)
    }
  }

  /**
   * Keep each hand on the same brush from frame to frame: first by nearness to where a
   * brush was, then any brush left over (a hand that jumped between two slow frames), then
   * by which hand it is. Two brushes at most (ids 1 and 2).
   */
  private assign(seen: SeenHand[]): [SeenHand, number][] {
    const out: [SeenHand, number][] = []
    const free = new Set([1, 2])
    const unmatched = new Map([...this.hands].filter(([id]) => free.has(id)))
    const nearest = (tip: Point, within: number) => {
      let best: HandState | null = null
      let bestD = within
      for (const h of unmatched.values()) {
        const d = Math.hypot(h.raw.x - tip.x, h.raw.y - tip.y)
        if (d < bestD) {
          best = h
          bestD = d
        }
      }
      return best
    }
    const take = (hand: SeenHand, id: number) => {
      free.delete(id)
      unmatched.delete(id)
      out.push([hand, id])
    }
    const rest: SeenHand[] = []
    for (const hand of seen.slice(0, 2)) {
      const h = nearest(hand.points[INDEX_TIP], MATCH)
      if (h) take(hand, h.id)
      else rest.push(hand)
    }
    for (const hand of rest) {
      const h = nearest(hand.points[INDEX_TIP], Infinity)
      // Too far to be one stroke: the brush lifts and starts afresh where the hand is now.
      if (h) this.drop(h.id)
      const want = hand.side === 'Left' ? 1 : 2
      const id = h ? h.id : free.has(want) ? want : [...free][0]
      if (id == null) continue
      take(hand, id)
    }
    return out
  }

  private update(id: number, hand: SeenHand, now: number, geo: Geometry) {
    const pts = hand.points
    const tip = pts[INDEX_TIP]
    const box = reachBox(geo)
    const u = clamp01((tip.x - box.x0) / box.w)
    const v = clamp01((tip.y - box.y0) / box.h)
    let h = this.hands.get(id)
    const px = u * geo.frameW
    const py = v * geo.frameH
    if (!h) {
      h = {
        id,
        // Steady at rest (1 Hz), quick once moving: the cutoff rises with speed in px/s.
        fx: new OneEuro(1.0, 0.006),
        fy: new OneEuro(1.0, 0.006),
        tx: px,
        ty: py,
        sx: px,
        sy: py,
        trail: [],
        holdUntil: 0,
        hx: px,
        hy: py,
        pose: 'paint',
        poseVotes: 0,
        pinching: false,
        pinchVotes: 0,
        pinchedAt: 0,
        clickPending: false,
        suspect: null,
        seenAt: now,
        missed: 0,
        fed: null,
        raw: tip,
      }
      this.hands.set(id, h)
    }
    h.seenAt = now
    h.missed = 0
    const aspect = geo.videoAspect
    if (h.suspect) {
      // The frame after a jump: it stands if this one is near it too.
      h.suspect = null
    } else if (dist(tip, h.raw, aspect) > JUMP) {
      h.suspect = tip
      return
    }
    h.raw = tip
    h.tx = h.fx.filter(px, now)
    h.ty = h.fy.filter(py, now)
    h.trail.push({ t: now, x: h.tx, y: h.ty })
    while (h.trail.length > 0 && now - h.trail[0].t > 300) h.trail.shift()

    // Pose, with votes so one odd frame never flips it.
    const size = Math.max(1e-3, dist(pts[WRIST], pts[MIDDLE_MCP], aspect))
    const want: Pose = isFist(pts, aspect) ? 'lift' : 'paint'
    if (want === h.pose) h.poseVotes = 0
    else if (++h.poseVotes >= POSE_FRAMES) {
      h.pose = want
      h.poseVotes = 0
      if (want === 'lift') h.pinching = false
    }

    // Pinch: a click where the finger was just before the thumb pulled it.
    if (h.pose === 'paint') {
      const gap = dist(pts[THUMB_TIP], pts[INDEX_TIP], aspect) / size
      h.pinchVotes = gap < PINCH_IN ? h.pinchVotes + 1 : 0
      if (!h.pinching && h.pinchVotes >= PINCH_FRAMES) {
        h.pinching = true
        h.pinchedAt = performance.now()
        const before = h.trail.find((p) => now - p.t <= 120) ?? h.trail[h.trail.length - 1]
        h.hx = before.x
        h.hy = before.y
        h.holdUntil = now + PINCH_HOLD_MS
        h.clickPending = true
        this.onPinch?.(tip)
      } else if (h.pinching && gap > PINCH_OUT) {
        h.pinching = false
        h.hx = h.sx
        h.hy = h.sy
        h.holdUntil = now + PINCH_HOLD_MS
      }
    }
    if (now < h.holdUntil) {
      // The brush stays put while the fingers snap together or apart, then glides on.
      h.tx = h.hx
      h.ty = h.hy
    }
  }

  /** Every screen frame: glide, feed the engine, and return what to draw. */
  tick(now: number): BrushView[] {
    const dt = Math.min(0.1, Math.max(0.001, (now - this.lastTick) / 1000))
    this.lastTick = now
    const geo = this.geometry()
    const k = 1 - Math.exp(-dt / GLIDE_S)
    const views: BrushView[] = []
    for (const h of [...this.hands.values()]) {
      if (now - h.seenAt > STALL_MS) {
        this.drop(h.id)
        continue
      }
      h.sx += (h.tx - h.sx) * k
      h.sy += (h.ty - h.sy) * k
      const u = h.sx / Math.max(1, geo.frameW)
      const v = h.sy / Math.max(1, geo.frameH)
      const paints = h.pose === 'paint' && !this.paused
      if (paints) {
        const moved = !h.fed || Math.hypot(h.sx - h.fed.x, h.sy - h.fed.y) > 0.5
        if (moved || h.clickPending) {
          this.feed(h.id, { u, v, click: h.clickPending })
          h.fed = { x: h.sx, y: h.sy }
        }
      } else if (h.fed) {
        this.feed(h.id, null)
        h.fed = null
      }
      h.clickPending = false
      views.push({ id: h.id, u, v, pose: h.pose, pinching: h.pinching, pinchedAt: h.pinchedAt })
    }
    return views
  }

  /** Each hand's index fingertip in the camera picture. */
  rawTips(): Point[] {
    return [...this.hands.values()].map((h) => h.raw)
  }

  private drop(id: number) {
    const h = this.hands.get(id)
    if (!h) return
    if (h.fed) this.feed(id, null)
    this.hands.delete(id)
  }

  /** Lift every brush (camera off, page hidden). */
  clear() {
    for (const id of [...this.hands.keys()]) this.drop(id)
  }
}

/** The reach box in the camera picture, its shape settled. */
export function reachBox(geo: Geometry) {
  const r = geo.reach
  let w = r.w
  let h = r.h ?? (w * geo.videoAspect) / Math.max(0.1, geo.frameW / Math.max(1, geo.frameH))
  // Too tall to fit the picture: shrink both, keeping the shape.
  if (h > 0.96) {
    w *= 0.96 / h
    h = 0.96
  }
  w = Math.min(w, 0.98)
  const x0 = Math.min(1 - w, Math.max(0, r.cx - w / 2))
  const y0 = Math.min(1 - h, Math.max(0, r.cy - h / 2))
  return { x0, y0, w, h }
}

/**
 * The model now and then reports one hand twice, slightly apart. Two hands whose palms
 * nearly overlap are one hand: keep the first (the more confident).
 */
function distinct(hands: SeenHand[], aspect: number): SeenHand[] {
  const out: SeenHand[] = []
  for (const hand of hands) {
    const size = dist(hand.points[WRIST], hand.points[MIDDLE_MCP], aspect)
    // Measured against the larger of the two: a garbled twin can come out tiny.
    const twin = out.some((o) => dist(palm(o.points), palm(hand.points), aspect) < Math.max(size, dist(o.points[WRIST], o.points[MIDDLE_MCP], aspect)) * 0.8)
    if (!twin) out.push(hand)
  }
  return out
}

/** The middle of the palm: wrist and the four knuckles. */
function palm(pts: Point[]): Point {
  const ids = [0, 5, 9, 13, 17]
  return { x: ids.reduce((a, i) => a + pts[i].x, 0) / ids.length, y: ids.reduce((a, i) => a + pts[i].y, 0) / ids.length }
}

/** A fist: the index finger curled, and at least two of the other three. */
function isFist(pts: Point[], aspect: number) {
  const curled = (pip: number, tip: number) => dist(pts[WRIST], pts[tip], aspect) < dist(pts[WRIST], pts[pip], aspect) * 1.08
  if (!curled(INDEX_PIP, INDEX_TIP)) return false
  return FINGERS.filter(([pip, tip]) => curled(pip, tip)).length >= 2
}

/** Distance in the camera picture with x scaled by its aspect, so it is the same in every direction. */
function dist(a: Point, b: Point, aspect: number) {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y)
}

function clamp01(x: number) {
  return Math.min(1, Math.max(0, x))
}
