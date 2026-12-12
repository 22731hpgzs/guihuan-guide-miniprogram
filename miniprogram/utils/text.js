/** Text formatting, reading-order comparator, and search indexing helpers. */

function fmt(n) {
  const rounded = Math.round(Number(n || 0) * 10) / 10;
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return safe.toFixed(1).replace('-', '−');
}

function fmtCopyCoords(w) {
  return [0, 1, 2]
    .map((i) => {
      const rounded = Math.round(Number((w && w[i]) || 0) * 10) / 10;
      const safe = Object.is(rounded, -0) ? 0 : rounded;
      return safe.toFixed(1);
    })
    .join(', ');
}

function fmtInt(n) {
  return String(Math.round(Number(n || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function regionName(landplots, p) {
  return (p && p.lp && landplots[p.lp]) || '';
}

function hubName(hubs, p) {
  return p && p.hub && p.hub !== 10101 ? hubs[p.hub] || '' : '';
}

function joinMeta(parts, title) {
  const out = [];
  const t = String(title || '').trim();
  for (let i = 0; i < parts.length; i += 1) {
    const s = String(parts[i] || '').trim();
    if (!s || s === t) continue;
    let dup = false;
    for (let j = 0; j < out.length; j += 1) {
      if (out[j] === s || out[j].indexOf(s) >= 0) {
        dup = true;
        break;
      }
    }
    if (!dup) out.push(s);
  }
  return out.join(' · ');
}

function splitParagraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Normalize whitespace before locating `query` so multi-space or cross-line
 * matches never produce negative slice offsets or misaligned highlights.
 */
function excerptSegments(text, query) {
  const norm = String(text || '').replace(/\s+/g, ' ').trim();
  const nq = String(query || '').replace(/\s+/g, ' ').trim();
  if (!norm || !nq) return [];
  const idx = norm.toLowerCase().indexOf(nq.toLowerCase());
  if (idx < 0) return [];
  const start = Math.max(0, idx - 14);
  const end = Math.min(norm.length, idx + nq.length + 26);
  const slice = norm.slice(start, end);
  const hitAt = idx - start;
  const segs = [];
  const before = (start > 0 ? '…' : '') + slice.slice(0, hitAt);
  const match = slice.slice(hitAt, hitAt + nq.length);
  const after = slice.slice(hitAt + nq.length) + (end < norm.length ? '…' : '');
  if (before) segs.push({ text: before, hit: false });
  if (match) segs.push({ text: match, hit: true });
  if (after) segs.push({ text: after, hit: false });
  return segs;
}

function byReadingOrder(a, b, regionOrder) {
  if (a.ord != null || b.ord != null) {
    const oa = a.ord != null ? a.ord : 1e9;
    const ob = b.ord != null ? b.ord : 1e9;
    if (oa !== ob) return oa - ob;
  }
  if (a.tier != null && a.tier !== b.tier) return a.tier - b.tier;
  const ra = regionOrder.has(a.lp) ? regionOrder.get(a.lp) : 99;
  const rb = regionOrder.has(b.lp) ? regionOrder.get(b.lp) : 99;
  return ra - rb || a.y - b.y || a.x - b.x;
}

function buildSearchIndex(points, texts, catsByKey, landplots, hubs) {
  return points.map((p) => {
    const cat = catsByKey.get(p.c);
    const tx = p.tx ? texts[p.tx] : null;
    const txText = tx
      ? [tx.title, tx.author, tx.body, ...(tx.lines || []).map((l) => l.join(' '))]
          .filter(Boolean)
          .join('\n')
      : '';
    const full = [txText, p.body || ''].filter(Boolean).join('\n');
    const headRaw = [p.t, p.s || '', cat ? cat.name : '', regionName(landplots, p), hubName(hubs, p)]
      .filter(Boolean)
      .join('\n');
    const normFull = full.replace(/\s+/g, ' ').trim();
    return {
      p,
      titleLower: String(p.t || '').toLowerCase(),
      headLower: headRaw.replace(/\s+/g, ' ').toLowerCase(),
      text: normFull,
      textLower: normFull.toLowerCase(),
    };
  });
}

function searchPoints(index, rawQuery, ctx) {
  const q = String(rawQuery || '').replace(/\s+/g, ' ').trim();
  if (!q) return { total: 0, items: [] };
  const ql = q.toLowerCase();
  const limit = ctx.limit || 100;
  const hits = [];
  for (let i = 0; i < index.length; i += 1) {
    const entry = index[i];
    let score = 0;
    let snip = [];
    if (entry.titleLower.indexOf(ql) >= 0) {
      score = 3;
    } else if (entry.headLower.indexOf(ql) >= 0) {
      score = 2;
      snip = entry.p.s ? excerptSegments(entry.p.s, q) : [];
    } else if (entry.textLower.indexOf(ql) >= 0) {
      score = 1;
      snip = excerptSegments(entry.text, q);
    }
    if (score > 0) {
      hits.push({
        p: entry.p,
        score,
        snip,
        here: entry.p.m === ctx.mapKey ? 1 : 0,
      });
    }
  }
  hits.sort((a, b) => {
    if (b.here !== a.here) return b.here - a.here;
    if (b.score !== a.score) return b.score - a.score;
    const ga = ctx.groupOrder.get(ctx.catsByKey.get(a.p.c).group);
    const gb = ctx.groupOrder.get(ctx.catsByKey.get(b.p.c).group);
    if (ga !== gb) return ga - gb;
    return byReadingOrder(a.p, b.p, ctx.regionOrder);
  });
  return {
    total: hits.length,
    items: hits.slice(0, limit),
  };
}

module.exports = {
  fmt,
  fmtCopyCoords,
  fmtInt,
  regionName,
  hubName,
  joinMeta,
  splitParagraphs,
  excerptSegments,
  byReadingOrder,
  buildSearchIndex,
  searchPoints,
};
