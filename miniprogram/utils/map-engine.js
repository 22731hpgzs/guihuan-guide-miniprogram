/**
 * Pure Canvas 2D tile-pyramid map engine for WeChat Mini Program.
 * Decoupled from `wx.*` globals so geometry, stacking, and label layout stay testable in Node.
 */
const { byReadingOrder } = require('./text');
const { resolveTile } = require('./assets');

const TILE = 256;
const BLEED = 2;
const MAX_ZOOM = 6;
const STACK_GAP_PX = 4;
const TIER = {
  travel: 1,
  explore: 2,
  combat: 2,
  lore: 3,
  treasure: 3,
  traverse: 3,
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function inPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function regionAt(mapMeta, mx, my) {
  if (!mapMeta || !mapMeta.regions) return null;
  for (let i = 0; i < mapMeta.regions.length; i += 1) {
    const r = mapMeta.regions[i];
    for (let j = 0; j < r.polys.length; j += 1) {
      if (inPoly(mx, my, r.polys[j])) return r;
    }
  }
  return null;
}

function boundaryBox(mapMeta) {
  const rings = mapMeta.boundary && mapMeta.boundary.length ? mapMeta.boundary : null;
  if (!rings) return { x0: 0, y0: 0, x1: mapMeta.size, y1: mapMeta.size };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < rings.length; i += 1) {
    const poly = rings[i];
    for (let j = 0; j < poly.length; j += 1) {
      const px = poly[j][0];
      const py = poly[j][1];
      if (px < x0) x0 = px;
      if (py < y0) y0 = py;
      if (px > x1) x1 = px;
      if (py > y1) y1 = py;
    }
  }
  return { x0, y0, x1, y1 };
}

function markerBaseSize(zoom) {
  if (zoom < 1.5) return 22;
  if (zoom < 2.25) return 26;
  if (zoom < 3) return 30;
  if (zoom < 4) return 34;
  return 38;
}

function markerSide(base, cat) {
  const t = TIER[cat.group] || 4;
  const isBadge = cat.style === 'badge' || cat.style === 'frame';
  let factor = 1;
  if (isBadge && t === 1) factor = 1.3;
  else if (isBadge && t === 2) factor = 1.15;
  else if (t === 1) factor = 1.12;
  else if (t === 3) factor = 0.84;
  else if (t === 4) factor = 0.72;
  return base * factor;
}

function rectsOverlap(a, b) {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

/**
 * Group markers whose rendered discs (plus stack badge gap) overlap behind the highest-priority pin.
 * Returns leaders sorted in priority order (index 0 = highest priority).
 */
function computeStacks(visibleItems, options) {
  const gapPx = options.gapPx != null ? options.gapPx : STACK_GAP_PX;
  const selectedId = options.selectedId || null;
  const catsByKey = options.catsByKey;
  const catOrder = options.catOrder;
  const regionOrder = options.regionOrder;

  const sorted = visibleItems.slice().sort((a, b) => {
    if (a.p.id === selectedId) return -1;
    if (b.p.id === selectedId) return 1;
    const ta = TIER[catsByKey.get(a.p.c).group] || 4;
    const tb = TIER[catsByKey.get(b.p.c).group] || 4;
    if (ta !== tb) return ta - tb;
    const ca = catOrder.has(a.p.c) ? catOrder.get(a.p.c) : 999;
    const cb = catOrder.has(b.p.c) ? catOrder.get(b.p.c) : 999;
    return ca - cb || byReadingOrder(a.p, b.p, regionOrder);
  });

  let maxSide = 24;
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i].side > maxSide) maxSide = sorted[i].side;
  }
  const cell = Math.max(24, Math.ceil(maxSide + gapPx));
  const grid = new Map();
  const leaders = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const it = sorted[i];
    const gx = Math.floor(it.sx / cell);
    const gy = Math.floor(it.sy / cell);
    let owner = null;
    let bestRatio = 1;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = grid.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k += 1) {
          const ld = bucket[k];
          const minDist = (it.side + ld.side) * 0.5 + gapPx;
          const d = Math.hypot(it.sx - ld.sx, it.sy - ld.sy);
          if (d < minDist && d / minDist < bestRatio) {
            bestRatio = d / minDist;
            owner = ld;
          }
        }
      }
    }
    if (owner) {
      owner.group.push(it.p);
      if (it.side > owner.maxSide) owner.maxSide = it.side;
    } else {
      const ld = { p: it.p, sx: it.sx, sy: it.sy, side: it.side, maxSide: it.side, group: [it.p] };
      leaders.push(ld);
      const cellKey = `${gx},${gy}`;
      let bucket = grid.get(cellKey);
      if (!bucket) {
        bucket = [];
        grid.set(cellKey, bucket);
      }
      bucket.push(ld);
    }
  }
  return leaders;
}

/**
 * Displace visible labels in screen space around opaque landmark badge rects and sibling labels.
 */
function computeLabelLayout(labels, badges, zoom, scale, project) {
  const pad = 14;
  const obstacles = [];
  for (let i = 0; i < badges.length; i += 1) {
    const b = badges[i];
    if (!b.icon) continue;
    const ob = b.ob || [-b.w / 2, -b.h / 2, b.w / 2, b.h / 2];
    const center = project(b.x, b.y);
    obstacles.push({
      x0: center.x + ob[0] * scale - pad,
      y0: center.y + ob[1] * scale - pad,
      x1: center.x + ob[2] * scale + pad,
      y1: center.y + ob[3] * scale + pad,
    });
  }

  const kindRank = { province: 0, region: 1, hub: 2 };
  const ordered = labels.slice().sort((a, b) => (kindRank[a.kind] || 9) - (kindRank[b.kind] || 9));
  const placed = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const l = ordered[i];
    if (!l.text) continue;
    const isProvince = l.kind === 'province';
    const isHub = l.kind === 'hub';
    const visible = Boolean(l.solo)
      || (isProvince && zoom < 2)
      || (l.kind === 'region' && zoom >= 2)
      || (isHub && zoom >= 2.75);
    if (!visible) continue;

    const fontSize = isProvince ? 30 : isHub ? 12.5 : 17;
    const tracking = isProvince ? 15 : isHub ? 3.5 : 6.5;
    const chars = Array.from(l.text).length;
    const sub = (isProvince || l.solo) && l.en ? l.en.toUpperCase() : '';
    const mainW = chars * fontSize + Math.max(0, chars - 1) * tracking;
    const subW = sub ? sub.length * 10.5 : 0;
    const boxW = Math.max(mainW, subW);
    const boxH = sub ? fontSize + 18 : fontSize + 4;
    const alpha = l.solo ? 0.96 : isHub ? 0.9 : l.kind === 'region' && zoom >= 3.5 ? 0.56 : 0.95;

    const anchor = project(l.x, l.y);
    const boxAt = (dx, dy) => ({
      x0: anchor.x + dx - boxW / 2,
      y0: anchor.y + dy - boxH / 2,
      x1: anchor.x + dx + boxW / 2,
      y1: anchor.y + dy + boxH / 2,
    });
    const collides = (box) => obstacles.some((o) => rectsOverlap(box, o));

    let dx = 0;
    let dy = 0;
    if (collides(boxAt(0, 0))) {
      let found = false;
      for (let step = 14; step <= 180 && !found; step += 12) {
        const tries = [
          [0, -step],
          [0, step],
          [step, -step * 0.6],
          [-step, -step * 0.6],
          [step, 0],
          [-step, 0],
        ];
        for (let t = 0; t < tries.length; t += 1) {
          if (!collides(boxAt(tries[t][0], tries[t][1]))) {
            dx = tries[t][0];
            dy = tries[t][1];
            found = true;
            break;
          }
        }
      }
    }

    const finalX = anchor.x + dx;
    const finalY = anchor.y + dy;
    placed.push({
      text: l.text,
      sub,
      kind: l.kind,
      x: finalX,
      y: finalY,
      fontSize,
      tracking,
      alpha,
    });
    obstacles.push({
      x0: finalX - boxW / 2 - 6,
      y0: finalY - boxH / 2 - 4,
      x1: finalX + boxW / 2 + 6,
      y1: finalY + boxH / 2 + 4,
    });
  }
  return placed;
}

function drawVectorGlyph(ctx, glyph, cx, cy, size) {
  const s = size / 24;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(s, s);
  ctx.strokeStyle = '#f1ecdc';
  ctx.fillStyle = 'transparent';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (glyph === 'hook') {
    ctx.arc(12, 4.8, 1.9, 0, Math.PI * 2);
    ctx.moveTo(12, 6.7);
    ctx.lineTo(12, 20);
    ctx.moveTo(8.2, 10.4);
    ctx.lineTo(15.8, 10.4);
    ctx.moveTo(5.2, 13.4);
    ctx.arc(12, 13.4, 6.8, Math.PI, 0, true);
  } else if (glyph === 'wind') {
    ctx.moveTo(3, 9);
    ctx.lineTo(12.2, 9);
    ctx.arc(12.2, 6.4, 2.6, Math.PI / 2, -Math.PI, true);
    ctx.moveTo(3, 13);
    ctx.lineTo(17, 13);
    ctx.arc(17, 15.6, 2.6, -Math.PI / 2, Math.PI, false);
    ctx.moveTo(3, 17);
    ctx.lineTo(10, 17);
  } else if (glyph === 'updraft') {
    const cols = [
      [7, 20, 9.6],
      [12, 20, 5.2],
      [17, 20, 9.6],
    ];
    for (let i = 0; i < cols.length; i += 1) {
      const [x, y0, y1] = cols[i];
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
      ctx.moveTo(x - 2.3, y1 + 2.4);
      ctx.lineTo(x, y1);
      ctx.lineTo(x + 2.3, y1 + 2.4);
    }
  } else if (glyph === 'portal') {
    ctx.ellipse(12, 12, 6, 8.4, 0, 0, Math.PI * 2);
    ctx.moveTo(12, 8.4);
    ctx.ellipse(12, 12, 2.6, 3.6, 0, -Math.PI / 2, Math.PI, false);
  } else if (glyph === 'quote') {
    ctx.rect(6.2, 7.6, 4.1, 4.1);
    ctx.moveTo(10.3, 11.7);
    ctx.quadraticCurveTo(10.2, 15.2, 6.5, 16.8);
    ctx.rect(13.6, 7.6, 4.1, 4.1);
    ctx.moveTo(17.7, 11.7);
    ctx.quadraticCurveTo(17.6, 15.2, 13.9, 16.8);
  } else if (glyph === 'paw') {
    ctx.fillStyle = '#f1ecdc';
    const toes = [
      [6.6, 10.6],
      [10, 6.9],
      [14, 6.9],
      [17.4, 10.6],
    ];
    for (let i = 0; i < toes.length; i += 1) {
      ctx.moveTo(toes[i][0] + 1.5, toes[i][1]);
      ctx.arc(toes[i][0], toes[i][1], 1.5, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(12, 15.8, 3.8, 3.1, 0, 0, Math.PI * 2);
  } else {
    // Fallback monster glyph.
    ctx.arc(12, 12.6, 5.8, Math.PI, 0, false);
    ctx.lineTo(17.8, 17.8);
    ctx.lineTo(15.2, 16.2);
    ctx.lineTo(12, 17.8);
    ctx.lineTo(8.8, 16.2);
    ctx.lineTo(6.2, 17.8);
    ctx.closePath();
    ctx.moveTo(10.5, 12);
    ctx.arc(9.8, 12, 0.7, 0, Math.PI * 2);
    ctx.moveTo(14.9, 12);
    ctx.arc(14.2, 12, 0.7, 0, Math.PI * 2);
  }
  ctx.stroke();
  ctx.restore();
}

function drawRoundedPill(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}

function drawSpacedText(ctx, text, cx, cy, tracking, strokeWidth) {
  const chars = Array.from(text);
  if (!chars.length) return;
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((sum, w) => sum + w, 0) + Math.max(0, chars.length - 1) * tracking;
  let cursor = cx - total / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (strokeWidth > 0) {
      ctx.lineWidth = strokeWidth;
      ctx.strokeText(ch, cursor, cy);
    }
    ctx.fillText(ch, cursor, cy);
    cursor += widths[i] + tracking;
  }
}

class MapEngine {
  constructor() {
    this.width = 375;
    this.height = 667;
    this.map = null;
    this.cx = 2048;
    this.cy = 2048;
    this.zoom = 1.5;
    this.minZoom = 0;
    this.maxZoom = MAX_ZOOM;
    this.anim = null;
    this.inertia = null;
    this.lastStacks = [];
  }

  setViewport(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    if (this.map) {
      this._recomputeMinZoom();
      this.clampCamera();
    }
  }

  setMap(mapMeta, padding) {
    this.map = mapMeta;
    this.anim = null;
    this.inertia = null;
    this.lastStacks = [];
    this._recomputeMinZoom();
    this.fitWorld(padding, false);
  }

  scale() {
    const nativeZ = this.map ? this.map.maxNativeZoom : 4;
    return Math.pow(2, this.zoom - nativeZ);
  }

  mapToScreen(mx, my) {
    const s = this.scale();
    return {
      x: (mx - this.cx) * s + this.width / 2,
      y: (my - this.cy) * s + this.height / 2,
    };
  }

  screenToMap(sx, sy) {
    const s = this.scale();
    return {
      x: this.cx + (sx - this.width / 2) / s,
      y: this.cy + (sy - this.height / 2) / s,
    };
  }

  centerWorld() {
    if (!this.map) return null;
    const x = this.cx;
    const y = this.cy;
    if (x < 0 || y < 0 || x > this.map.size || y > this.map.size) return null;
    const r = regionAt(this.map, x, y);
    return {
      wx: (x + this.map.left) / this.map.scale,
      wz: (this.map.top - y) / this.map.scale,
      region: r ? r.name : '',
    };
  }

  _recomputeMinZoom() {
    const box = boundaryBox(this.map);
    const bw = Math.max(128, box.x1 - box.x0);
    const bh = Math.max(128, box.y1 - box.y0);
    const fitScale = Math.min((this.width * 0.9) / bw, (this.height * 0.72) / bh);
    const fitZ = this.map.maxNativeZoom + Math.log2(Math.max(0.01, fitScale));
    this.minZoom = clamp(Math.floor((fitZ - 0.85) * 4) / 4, 0, 3);
  }

  clampCamera() {
    if (!this.map) return;
    this.zoom = clamp(this.zoom, this.minZoom, this.maxZoom);
    const pad = this.map.size * 0.14;
    this.cx = clamp(this.cx, -pad, this.map.size + pad);
    this.cy = clamp(this.cy, -pad, this.map.size + pad);
  }

  stopMotion() {
    this.anim = null;
    this.inertia = null;
  }

  panBy(dx, dy) {
    this.stopMotion();
    const s = this.scale();
    this.cx -= dx / s;
    this.cy -= dy / s;
    this.clampCamera();
  }

  zoomAt(screenX, screenY, nextZoom) {
    this.stopMotion();
    const clamped = clamp(nextZoom, this.minZoom, this.maxZoom);
    const before = this.screenToMap(screenX, screenY);
    this.zoom = clamped;
    const s = this.scale();
    this.cx = before.x - (screenX - this.width / 2) / s;
    this.cy = before.y - (screenY - this.height / 2) / s;
    this.clampCamera();
  }

  startInertia(vx, vy) {
    const speed = Math.hypot(vx, vy);
    if (speed < 0.08) return false;
    const cap = 2.4;
    const ratio = speed > cap ? cap / speed : 1;
    this.anim = null;
    this.inertia = { vx: vx * ratio, vy: vy * ratio, lastAt: Date.now() };
    return true;
  }

  fitWorld(padding, animate) {
    if (!this.map) return;
    const pad = padding || { top: 90, right: 20, bottom: 130, left: 20 };
    const availW = Math.max(120, this.width - pad.left - pad.right);
    const availH = Math.max(120, this.height - pad.top - pad.bottom);
    const box = boundaryBox(this.map);
    const bw = Math.max(128, box.x1 - box.x0);
    const bh = Math.max(128, box.y1 - box.y0);
    const scale = Math.min(availW / bw, availH / bh) * 0.94;
    const targetZoom = clamp(this.map.maxNativeZoom + Math.log2(scale), this.minZoom, this.maxZoom);
    const midX = (box.x0 + box.x1) / 2;
    const midY = (box.y0 + box.y1) / 2;
    this.flyTo(midX, midY, targetZoom, pad, animate ? 380 : 0);
  }

  flyTo(mx, my, targetZoom, padding, durationMs) {
    if (!this.map) return;
    const pad = padding || { top: 90, right: 20, bottom: 130, left: 20 };
    const z = clamp(targetZoom, this.minZoom, this.maxZoom);
    const s = Math.pow(2, z - this.map.maxNativeZoom);
    const offsetX = (pad.left + (this.width - pad.right) - this.width) / 2;
    const offsetY = (pad.top + (this.height - pad.bottom) - this.height) / 2;
    const destX = mx - offsetX / s;
    const destY = my - offsetY / s;
    this.inertia = null;
    if (!durationMs || durationMs <= 0) {
      this.anim = null;
      this.cx = destX;
      this.cy = destY;
      this.zoom = z;
      this.clampCamera();
      return;
    }
    this.anim = {
      startAt: Date.now(),
      duration: durationMs,
      fromX: this.cx,
      fromY: this.cy,
      fromZ: this.zoom,
      toX: destX,
      toY: destY,
      toZ: z,
    };
  }

  step(now) {
    let moving = false;
    if (this.anim) {
      const a = this.anim;
      const t = clamp((now - a.startAt) / a.duration, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      this.cx = a.fromX + (a.toX - a.fromX) * ease;
      this.cy = a.fromY + (a.toY - a.fromY) * ease;
      this.zoom = a.fromZ + (a.toZ - a.fromZ) * ease;
      this.clampCamera();
      if (t >= 1) this.anim = null;
      else moving = true;
    } else if (this.inertia) {
      const inr = this.inertia;
      const dt = clamp(now - inr.lastAt, 0, 48);
      inr.lastAt = now;
      if (dt > 0) {
        const s = this.scale();
        this.cx -= (inr.vx * dt) / s;
        this.cy -= (inr.vy * dt) / s;
        this.clampCamera();
        const decay = Math.exp(-dt / 150);
        inr.vx *= decay;
        inr.vy *= decay;
      }
      if (Math.hypot(inr.vx, inr.vy) < 0.025) this.inertia = null;
      else moving = true;
    }
    return moving;
  }

  hitTest(sx, sy) {
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.lastStacks.length; i += 1) {
      const ld = this.lastStacks[i];
      const radius = Math.max(22, ld.side * 0.65);
      const d = Math.hypot(sx - ld.sx, sy - ld.sy);
      if (d <= radius && d < bestDist) {
        bestDist = d;
        best = ld;
      }
    }
    return best;
  }

  draw(ctx, now, state, cache) {
    const m = this.map;
    if (!m) return;
    const w = this.width;
    const h = this.height;
    const scale = this.scale();

    ctx.save();
    ctx.fillStyle = m.background || '#181f1c';
    ctx.fillRect(0, 0, w, h);

    this._drawTiles(ctx, m, scale, w, h, cache);
    this._drawBoundaryAndRegions(ctx, m, scale);
    this._drawBadges(ctx, m, scale, w, h, cache);
    this._drawExtras(ctx, m, scale, state);
    this._drawMarkers(ctx, m, scale, w, h, now, state, cache);
    this._drawLabels(ctx, m, scale, w, h);
    ctx.restore();
  }

  _drawTiles(ctx, m, scale, w, h, cache) {
    const maxZ = m.maxNativeZoom;
    const z = clamp(Math.round(this.zoom), 0, maxZ);
    const count = 1 << z;
    const tileMapSize = m.size / count;
    const tileScreen = tileMapSize * scale;

    // Warm root zoom-0 tile once so zooming into unloaded regions always has a backdrop.
    cache.getTile(resolveTile(m, 0, 0, 0));

    const topLeft = this.screenToMap(0, 0);
    const botRight = this.screenToMap(w, h);
    const x0 = clamp(Math.floor(topLeft.x / tileMapSize), 0, count - 1);
    const x1 = clamp(Math.floor(botRight.x / tileMapSize), 0, count - 1);
    const y0 = clamp(Math.floor(topLeft.y / tileMapSize), 0, count - 1);
    const y1 = clamp(Math.floor(botRight.y / tileMapSize), 0, count - 1);

    const padScreen = 0.6;
    const padSrc = Math.min(BLEED, padScreen * (TILE / Math.max(1, tileScreen)));

    for (let ty = y0; ty <= y1; ty += 1) {
      for (let tx = x0; tx <= x1; tx += 1) {
        const pt = this.mapToScreen(tx * tileMapSize, ty * tileMapSize);
        const info = resolveTile(m, z, tx, ty);
        const img = cache.getTile(info);
        if (img) {
          ctx.drawImage(
            img,
            BLEED - padSrc,
            BLEED - padSrc,
            TILE + padSrc * 2,
            TILE + padSrc * 2,
            pt.x - padScreen,
            pt.y - padScreen,
            tileScreen + padScreen * 2,
            tileScreen + padScreen * 2
          );
          continue;
        }
        // Paint the highest-resolution already-decoded ancestor slice while waiting.
        for (let az = z - 1; az >= 0; az -= 1) {
          const factor = 1 << (z - az);
          const ax = Math.floor(tx / factor);
          const ay = Math.floor(ty / factor);
          const anc = cache.peekTile(`${m.key}/${az}/${ax}_${ay}`);
          if (!anc) continue;
          const sub = TILE / factor;
          const sx = BLEED + (tx - ax * factor) * sub;
          const sy = BLEED + (ty - ay * factor) * sub;
          ctx.drawImage(
            anc,
            sx,
            sy,
            sub,
            sub,
            pt.x - padScreen,
            pt.y - padScreen,
            tileScreen + padScreen * 2,
            tileScreen + padScreen * 2
          );
          break;
        }
      }
    }
  }

  _traceRings(ctx, rings) {
    for (let i = 0; i < rings.length; i += 1) {
      const poly = rings[i];
      if (!poly || poly.length < 2) continue;
      const first = this.mapToScreen(poly[0][0], poly[0][1]);
      ctx.moveTo(first.x, first.y);
      for (let j = 1; j < poly.length; j += 1) {
        const pt = this.mapToScreen(poly[j][0], poly[j][1]);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
    }
  }

  _drawBoundaryAndRegions(ctx, m) {
    if (m.boundary && m.boundary.length) {
      ctx.save();
      ctx.beginPath();
      const pad = 200;
      ctx.rect(-pad, -pad, this.width + pad * 2, this.height + pad * 2);
      this._traceRings(ctx, m.boundary);
      ctx.fillStyle = 'rgba(11, 17, 15, 0.42)';
      ctx.fill('evenodd');

      ctx.beginPath();
      this._traceRings(ctx, m.boundary);
      ctx.strokeStyle = 'rgba(223, 241, 231, 0.56)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
    }
    if (m.regions && m.regions.length > 1) {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < m.regions.length; i += 1) {
        this._traceRings(ctx, m.regions[i].polys);
      }
      ctx.setLineDash([3, 6]);
      ctx.strokeStyle = 'rgba(240, 233, 211, 0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawBadges(ctx, m, scale, w, h, cache) {
    if (!m.badges || !m.badges.length) return;
    ctx.save();
    ctx.globalAlpha = this.zoom < 2 ? 0.85 : 1;
    for (let i = 0; i < m.badges.length; i += 1) {
      const b = m.badges[i];
      if (!b.icon) continue;
      const center = this.mapToScreen(b.x, b.y);
      const dw = b.w * scale;
      const dh = b.h * scale;
      if (center.x + dw / 2 < 0 || center.x - dw / 2 > w || center.y + dh / 2 < 0 || center.y - dh / 2 > h) {
        continue;
      }
      const img = cache.getIcon(b.icon);
      if (img) {
        ctx.drawImage(img, center.x - dw / 2, center.y - dh / 2, dw, dh);
      }
    }
    ctx.restore();
  }

  _drawExtras(ctx, m, scale, state) {
    const enabled = state.enabled;
    const circles = state.circles;
    if (circles && circles.length) {
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1.2;
      for (let i = 0; i < circles.length; i += 1) {
        const c = circles[i];
        if (c.m !== m.key || !enabled.has(c.c)) continue;
        const pt = this.mapToScreen(c.x, c.y);
        const r = c.r * scale;
        if (pt.x + r < 0 || pt.x - r > this.width || pt.y + r < 0 || pt.y - r > this.height) continue;
        const cat = state.catsByKey.get(c.c);
        const warm = (cat && cat.group === 'treasure') || c.c === 'chesthunt';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fillStyle = warm ? 'rgba(215, 196, 143, 0.08)' : 'rgba(236, 231, 215, 0.07)';
        ctx.fill();
        ctx.strokeStyle = warm ? 'rgba(215, 196, 143, 0.72)' : 'rgba(236, 231, 215, 0.68)';
        ctx.stroke();
      }
      ctx.restore();
    }

    const paths = state.paths;
    if (paths && paths.length) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < paths.length; i += 1) {
        const path = paths[i];
        if (path.m !== m.key || !enabled.has(path.c) || path.pts.length < 2) continue;
        ctx.beginPath();
        const first = this.mapToScreen(path.pts[0][0], path.pts[0][1]);
        ctx.moveTo(first.x, first.y);
        for (let j = 1; j < path.pts.length; j += 1) {
          const pt = this.mapToScreen(path.pts[j][0], path.pts[j][1]);
          ctx.lineTo(pt.x, pt.y);
        }
        ctx.strokeStyle = 'rgba(128, 225, 218, 0.2)';
        ctx.lineWidth = 7;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(201, 251, 246, 0.95)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawMarkers(ctx, m, scale, w, h, now, state, cache) {
    const base = markerBaseSize(this.zoom);
    const margin = 48;
    const visible = [];
    const seenSelected = { value: false };
    const selectedId = state.selectedId;
    const hideFound = state.hideFound;
    const found = state.found;

    state.enabled.forEach((catKey) => {
      const cat = state.catsByKey.get(catKey);
      const list = state.pointsBy.get(`${m.key}|${catKey}`);
      if (!cat || !list) return;
      const side = markerSide(base, cat);
      for (let i = 0; i < list.length; i += 1) {
        const p = list[i];
        const isSel = p.id === selectedId;
        if (hideFound && found.has(p.id) && !isSel) continue;
        const sx = (p.x - this.cx) * scale + w / 2;
        const sy = (p.y - this.cy) * scale + h / 2;
        if (sx < -margin || sx > w + margin || sy < -margin || sy > h + margin) continue;
        if (isSel) seenSelected.value = true;
        visible.push({ p, sx, sy, side });
      }
    });

    // Keep the selected marker pinned on screen even when its category layer is toggled off.
    if (selectedId && !seenSelected.value) {
      const sp = state.byId.get(selectedId);
      if (sp && sp.m === m.key) {
        const cat = state.catsByKey.get(sp.c);
        const sx = (sp.x - this.cx) * scale + w / 2;
        const sy = (sp.y - this.cy) * scale + h / 2;
        if (sx >= -margin && sx <= w + margin && sy >= -margin && sy <= h + margin && cat) {
          visible.push({ p: sp, sx, sy, side: markerSide(base, cat) });
        }
      }
    }

    const leaders = computeStacks(visible, {
      gapPx: STACK_GAP_PX,
      selectedId,
      catsByKey: state.catsByKey,
      catOrder: state.catOrder,
      regionOrder: state.regionOrder,
    });
    this.lastStacks = leaders;

    // Draw lowest-priority markers first so priority leaders and selection render crisp on top.
    for (let i = leaders.length - 1; i >= 0; i -= 1) {
      const ld = leaders[i];
      const p = ld.p;
      const cat = state.catsByKey.get(p.c);
      const isSelected = p.id === selectedId;
      const isFound = found.has(p.id);
      this._drawSingleMarker(ctx, p, cat, ld.sx, ld.sy, ld.side, isFound, isSelected, ld.group.length, now, cache);
    }
  }

  _drawSingleMarker(ctx, p, cat, sx, sy, side, isFound, isSelected, stackCount, now, cache) {
    const r = side / 2;
    ctx.save();
    if (isFound && !isSelected) ctx.globalAlpha = 0.44;

    if (isSelected) {
      const phase = (now % 1800) / 1800;
      const ease = 1 - Math.pow(1 - phase, 2);
      ctx.save();
      ctx.beginPath();
      ctx.arc(sx, sy, (r + 6) * (1 + 0.55 * ease), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(128, 225, 218, ${(0.88 * (1 - phase)).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sx, sy, r + 6, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(11, 17, 15, 0.85)';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = '#80e1da';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    const rawSrc = p.ic || cat.icon || '';
    const img = rawSrc && cat.style !== 'svg' ? cache.getIcon(rawSrc) : null;

    if (!rawSrc || cat.style === 'svg') {
      this._drawDisc(ctx, sx, sy, r, '#283630', 'rgba(236, 231, 215, 0.68)');
      drawVectorGlyph(ctx, cat.glyph || 'monster', sx, sy, side * 0.6);
    } else if (cat.style === 'glyph') {
      this._drawDisc(ctx, sx, sy, r, '#24312b', 'rgba(236, 231, 215, 0.68)');
      if (img) {
        const inner = side * 0.6;
        ctx.drawImage(img, sx - inner / 2, sy - inner / 2, inner, inner);
      }
    } else if (cat.style === 'item') {
      this._drawDisc(ctx, sx, sy, r, '#2a342c', 'rgba(215, 196, 143, 0.86)');
      if (img) {
        const inner = side * 0.8;
        ctx.drawImage(img, sx - inner / 2, sy - inner / 2, inner, inner);
      }
    } else if (cat.style === 'head') {
      this._drawDisc(ctx, sx, sy, r, '#24302b', 'rgba(236, 231, 215, 0.68)');
      if (img) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, r - 0.8, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, sx - r, sy - r, side, side);
        ctx.restore();
      } else {
        drawVectorGlyph(ctx, 'monster', sx, sy, side * 0.56);
      }
    } else if (cat.style === 'frame') {
      const fSide = side * 1.14;
      if (img) ctx.drawImage(img, sx - fSide / 2, sy - fSide / 2, fSide, fSide);
      else this._drawDisc(ctx, sx, sy, r, '#24302b', 'rgba(215, 196, 143, 0.82)');
      const headImg = p.head ? cache.getIcon(p.head) : null;
      if (headImg) {
        const hr = fSide * 0.33;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, hr, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(headImg, sx - hr, sy - hr, hr * 2, hr * 2);
        ctx.restore();
      }
    } else if (img) {
      ctx.drawImage(img, sx - r, sy - r, side, side);
    } else {
      this._drawDisc(ctx, sx, sy, r * 0.65, '#24302b', 'rgba(236, 231, 215, 0.55)');
    }

    if (isFound) {
      const dr = Math.max(5.5, side * 0.22);
      const dx = sx + r - dr * 0.45;
      const dy = sy + r - dr * 0.45;
      ctx.beginPath();
      ctx.arc(dx, dy, dr + 1.2, 0, Math.PI * 2);
      ctx.fillStyle = '#0f1513';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(dx, dy, dr, 0, Math.PI * 2);
      ctx.fillStyle = '#80e1da';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(dx - dr * 0.45, dy + dr * 0.02);
      ctx.lineTo(dx - dr * 0.12, dy + dr * 0.36);
      ctx.lineTo(dx + dr * 0.46, dy - dr * 0.32);
      ctx.strokeStyle = '#0f1513';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    ctx.restore();

    if (stackCount > 1) {
      const label = stackCount > 99 ? '99+' : String(stackCount);
      ctx.save();
      ctx.font = '600 10px sans-serif';
      const tw = ctx.measureText(label).width;
      const ph = 16;
      const pw = Math.max(16, Math.ceil(tw) + 8);
      const px = sx + r - pw * 0.55;
      const py = sy - r - ph * 0.42;
      drawRoundedPill(ctx, px, py, pw, ph, 8);
      ctx.fillStyle = '#101714';
      ctx.fill();
      ctx.strokeStyle = 'rgba(215, 196, 143, 0.92)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = '#e7d5a3';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px + pw / 2, py + ph / 2 + 0.5);
      ctx.restore();
    }
  }

  _drawDisc(ctx, sx, sy, r, fill, stroke) {
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }

  _drawLabels(ctx, m, scale, w, h) {
    if (!m.labels || !m.labels.length) return;
    const placed = computeLabelLayout(m.labels, m.badges || [], this.zoom, scale, (x, y) => this.mapToScreen(x, y));
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(9, 14, 12, 0.94)';
    for (let i = 0; i < placed.length; i += 1) {
      const lb = placed[i];
      if (lb.x < -160 || lb.x > w + 160 || lb.y < -80 || lb.y > h + 80) continue;
      ctx.globalAlpha = lb.alpha;
      ctx.font = `600 ${lb.fontSize}px "Songti SC", "STSong", "Noto Serif SC", serif`;
      ctx.fillStyle = lb.kind === 'hub' ? '#e5d4a2' : '#f4efdf';
      const mainY = lb.sub ? lb.y - 7 : lb.y;
      drawSpacedText(ctx, lb.text, lb.x, mainY, lb.tracking, lb.kind === 'province' ? 4.5 : 3.4);
      if (lb.sub) {
        ctx.font = '600 9.5px sans-serif';
        ctx.fillStyle = 'rgba(244, 239, 223, 0.78)';
        drawSpacedText(ctx, lb.sub, lb.x, mainY + lb.fontSize * 0.72, 4.2, 2.5);
      }
    }
    ctx.restore();
  }
}

module.exports = {
  TILE,
  BLEED,
  MAX_ZOOM,
  STACK_GAP_PX,
  TIER,
  inPoly,
  regionAt,
  boundaryBox,
  computeStacks,
  computeLabelLayout,
  MapEngine,
};
