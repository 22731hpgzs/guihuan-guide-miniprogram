/** Pure-ASCII SVG line icons encoded as base64 data URIs for crisp WXML rendering. */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeAsciiBase64(input) {
  let out = '';
  for (let i = 0; i < input.length; i += 3) {
    const c1 = input.charCodeAt(i);
    const has2 = i + 1 < input.length;
    const has3 = i + 2 < input.length;
    const c2 = has2 ? input.charCodeAt(i + 1) : 0;
    const c3 = has3 ? input.charCodeAt(i + 2) : 0;
    const triple = (c1 << 16) | (c2 << 8) | c3;
    out += B64[(triple >> 18) & 63];
    out += B64[(triple >> 12) & 63];
    out += has2 ? B64[(triple >> 6) & 63] : '=';
    out += has3 ? B64[triple & 63] : '=';
  }
  return out;
}

function makeUri(body, color, strokeWidth) {
  const sw = strokeWidth || 1.75;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  return 'data:image/svg+xml;base64,' + encodeAsciiBase64(svg);
}

const BODIES = {
  hook: '<circle cx="12" cy="4.6" r="1.9"/><path d="M12 6.5V20M8.2 10.2h7.6M5 13.4a7 7 0 0 0 14 0"/>',
  wind: '<path d="M3 8.5h9.5a2.8 2.8 0 1 0-2.8-2.8M3 12.5h14.5a2.8 2.8 0 1 1-2.8 2.8M3 16.5h7"/>',
  updraft: '<path d="M7 20V9.5M4.6 11.8 7 9.4l2.4 2.4M12 20V5M9.6 7.4 12 5l2.4 2.4M17 20V9.5M14.6 11.8 17 9.4l2.4 2.4"/>',
  portal: '<ellipse cx="12" cy="12" rx="6.2" ry="8.6"/><path d="M12 8.2a2.6 3.8 0 1 1-2.6 3.8"/>',
  quote: '<path d="M6.5 7.5h4v4c0 2.8-1.4 4.6-4 5.5M13.5 7.5h4v4c0 2.8-1.4 4.6-4 5.5"/>',
  paw: '<circle cx="6.6" cy="10.4" r="1.7"/><circle cx="10" cy="6.6" r="1.7"/><circle cx="14" cy="6.6" r="1.7"/><circle cx="17.4" cy="10.4" r="1.7"/><path d="M8.4 17.2c0-2.6 1.6-4.6 3.6-4.6s3.6 2 3.6 4.6c0 1.6-1.5 2.4-3.6 2.4s-3.6-.8-3.6-2.4z"/>',
  monster: '<path d="M6 15a6 6 0 1 1 12 0v2.5l-2-1.2-2 1.2-2-1.2-2 1.2-2-1.2-2 1.2Z"/><circle cx="9.8" cy="12" r="1"/><circle cx="14.2" cy="12" r="1"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  layers: '<path d="m12 4 8 4.2-8 4.2L4 8.2 12 4Z"/><path d="m4 12.2 8 4.2 8-4.2"/><path d="m4 16.2 8 4.2 8-4.2"/>',
  list: '<path d="M9 7h10M9 12h10M9 17h10M5 7h.01M5 12h.01M5 17h.01"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  check: '<path d="m5 12.5 4.2 4.2L19 7"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  share: '<path d="M12 4v10M8 8l4-4 4 4"/><path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>',
  locate: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/><circle cx="12" cy="12" r="7"/>',
  prev: '<path d="m15 6-6 6 6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  plus: '<path d="M12 6v12M6 12h12"/>',
  minus: '<path d="M6 12h12"/>',
  fit: '<path d="M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4"/>',
};

const GLYPHS = {
  hook: makeUri(BODIES.hook, '#f1ecdc', 1.8),
  wind: makeUri(BODIES.wind, '#f1ecdc', 1.8),
  updraft: makeUri(BODIES.updraft, '#f1ecdc', 1.8),
  portal: makeUri(BODIES.portal, '#f1ecdc', 1.8),
  quote: makeUri(BODIES.quote, '#f1ecdc', 1.8),
  paw: makeUri(BODIES.paw, '#f1ecdc', 1.8),
  monster: makeUri(BODIES.monster, '#f1ecdc', 1.8),
};

const UI = {
  search: makeUri(BODIES.search, '#7e8a82', 1.8),
  layers: makeUri(BODIES.layers, '#80e1da', 1.7),
  list: makeUri(BODIES.list, '#9ea8a0', 1.75),
  close: makeUri(BODIES.close, '#c6cdc5', 1.85),
  chevron: makeUri(BODIES.chevron, '#88948c', 1.85),
  checkInk: makeUri(BODIES.check, '#ece7d7', 2.2),
  checkCyan: makeUri(BODIES.check, '#80e1da', 2.3),
  copy: makeUri(BODIES.copy, '#9ea8a0', 1.75),
  share: makeUri(BODIES.share, '#c6cdc5', 1.75),
  locate: makeUri(BODIES.locate, '#c6cdc5', 1.75),
  prev: makeUri(BODIES.prev, '#c6cdc5', 1.9),
  next: makeUri(BODIES.next, '#c6cdc5', 1.9),
  plus: makeUri(BODIES.plus, '#d9dfd6', 1.9),
  minus: makeUri(BODIES.minus, '#d9dfd6', 1.9),
  fit: makeUri(BODIES.fit, '#d9dfd6', 1.8),
};

module.exports = { GLYPHS, UI };
