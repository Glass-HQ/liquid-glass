/**
 * Scroll prediction for the glass.
 *
 * The browser scrolls the page on its compositor, outside script. A frame of glass is drawn from
 * scroll offsets read in script, sent to the worker and shown on a later display frame, by which
 * time the page has moved on: the content seen through the glass trails the page around it by
 * one to two frames, a gap that grows with speed (30 px at 1,500 px/s on a 60 Hz display).
 *
 * So each frame is drawn for where the page will be when it is shown: the offsets read now,
 * moved on by the scroll's velocity times the latency. Velocity comes from the offsets of the
 * last frames and is dropped as soon as they stop changing, so a stop never overshoots for more
 * than a frame, and the viewport's prediction is clamped to the scroll range.
 */

const VIEWPORT = 0;
const FIXED = 1;

/** A scroll that hasn't moved for this long has stopped. */
const STOP_MS = 50;
/** Never predict further than this, CSS px. */
const MAX_LEAD_PX = 120;

interface Track {
  x: number;
  y: number;
  vx: number;
  vy: number;
  at: number;
  movedAt: number;
}

export interface ScrollPredictor {
  /** Offsets as flat [id, dx, dy, ...], moved on by `leadMs` of their current velocity. */
  predict(raw: Float32Array, now: number, leadMs: number): Float32Array;
}

export function createScrollPredictor(): ScrollPredictor {
  const tracks = new Map<number, Track>();
  return {
    predict(raw, now, leadMs) {
      const out = new Float32Array(raw);
      if (leadMs <= 0) return out;
      // How far the viewport can still scroll each way, for clamping.
      const root = document.scrollingElement ?? document.documentElement;
      const maxY = root.scrollHeight - innerHeight;
      const maxX = root.scrollWidth - innerWidth;
      let viewportX = 0;
      let viewportY = 0;
      const seen = new Set<number>();
      for (let at = 0; at < raw.length; at += 3) {
        const id = raw[at] as number;
        const x = raw[at + 1] as number;
        const y = raw[at + 2] as number;
        seen.add(id);
        let track = tracks.get(id);
        if (!track) {
          tracks.set(id, { x, y, vx: 0, vy: 0, at: now, movedAt: -Infinity });
          continue;
        }
        const dt = now - track.at;
        if (dt > 0 && (x !== track.x || y !== track.y)) {
          // Smooth over two frames; a reversal starts afresh.
          const vx = (x - track.x) / dt;
          const vy = (y - track.y) / dt;
          track.vx = Math.sign(vx) === Math.sign(track.vx) ? (vx + track.vx) / 2 : vx;
          track.vy = Math.sign(vy) === Math.sign(track.vy) ? (vy + track.vy) / 2 : vy;
          track.movedAt = now;
        } else if (now - track.movedAt > STOP_MS) {
          track.vx = 0;
          track.vy = 0;
        }
        if (dt > 0) {
          track.x = x;
          track.y = y;
          track.at = now;
        }
        if (id === FIXED) continue;
        let leadX = clamp(track.vx * leadMs, MAX_LEAD_PX);
        let leadY = clamp(track.vy * leadMs, MAX_LEAD_PX);
        if (id === VIEWPORT) {
          leadX = Math.max(-scrollX, Math.min(maxX - scrollX, leadX));
          leadY = Math.max(-scrollY, Math.min(maxY - scrollY, leadY));
          viewportX = leadX;
          viewportY = leadY;
        }
        out[at + 1] = x + leadX;
        out[at + 2] = y + leadY;
      }
      // Fixed content moves against the viewport.
      for (let at = 0; at < raw.length; at += 3) {
        if (raw[at] !== FIXED) continue;
        out[at + 1] = (raw[at + 1] as number) - viewportX;
        out[at + 2] = (raw[at + 2] as number) - viewportY;
      }
      for (const id of tracks.keys()) if (!seen.has(id)) tracks.delete(id);
      return out;
    },
  };
}

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));
