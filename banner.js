// Generates the update banners. Everything is drawn from scratch, no external images.
// If @napi-rs/canvas is missing the functions return null and the bot just skips the image.
const path = require('path');

let lib = null;
try { lib = require('@napi-rs/canvas'); } catch { /* optional dependency */ }

let fontsReady = false;
function ensureFonts() {
  if (fontsReady || !lib) return;
  fontsReady = true;
  try {
    const dir = path.join(path.dirname(require.resolve('@fontsource/inter/package.json')), 'files');
    lib.GlobalFonts.registerFromPath(path.join(dir, 'inter-latin-800-normal.woff'), 'BotBold');
    lib.GlobalFonts.registerFromPath(path.join(dir, 'inter-latin-500-normal.woff'), 'BotText');
  } catch (e) { console.error('Banner fonts not available:', e.message); }
}

const W = 1100;
const H = 340;

const KINDS = {
  live:     { label: 'LIVE UPDATE',      color: '#3ddc84' },
  future:   { label: 'FUTURE BUILD',     color: '#b388ff' },
  rollback: { label: 'ROLLBACK',         color: '#ffb347' },
  overview: { label: 'VERSION OVERVIEW', color: '#4da3ff' },
  exploit:  { label: 'EXPLOIT UPDATE',   color: '#ffd24d' },
  status:   { label: 'STATUS CHANGE',    color: '#ff6b81' },
  tracking: { label: 'TRACKING ON',      color: '#4da3ff' },
};

function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fit(ctx, text, family, maxW, start, min = 22) {
  let size = start;
  ctx.font = `${size}px ${family}`;
  while (ctx.measureText(text).width > maxW && size > min) {
    size -= 2;
    ctx.font = `${size}px ${family}`;
  }
  return size;
}

function alpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function hexagon(ctx, cx, cy, r, rot = 0) {
  ctx.beginPath();
  for (let n = 0; n < 6; n++) {
    const a = rot + (Math.PI / 3) * n;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    if (n === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function base(kindKey) {
  ensureFonts();
  const kind = KINDS[kindKey] ?? KINDS.live;
  const canvas = lib.createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0c1018';
  ctx.fillRect(0, 0, W, H);

  // dot grid
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let x = 24; x < W; x += 30) for (let y = 24; y < H; y += 30) ctx.fillRect(x, y, 2, 2);

  // nested hexagons on the right
  const cx = 905;
  const cy = 170;
  [[152, 0.10], [112, 0.18], [74, 0.30]].forEach(([r, a], n) => {
    hexagon(ctx, cx, cy, r, Math.PI / 6 + n * 0.12);
    ctx.lineWidth = 3;
    ctx.strokeStyle = alpha(kind.color, a + 0.25);
    ctx.stroke();
    ctx.fillStyle = alpha(kind.color, a * 0.35);
    ctx.fill();
  });
  hexagon(ctx, cx, cy, 28, Math.PI / 6);
  ctx.fillStyle = kind.color;
  ctx.fill();

  // left accent bar
  ctx.fillStyle = kind.color;
  ctx.fillRect(0, 0, 10, H);

  // kind chip
  ctx.font = '800 17px BotBold';
  const label = kind.label;
  const cw = ctx.measureText(label).width + 36;
  rrect(ctx, 48, 40, cw, 38, 19);
  ctx.fillStyle = kind.color;
  ctx.fill();
  ctx.fillStyle = '#0c1018';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 66, 60);
  ctx.textBaseline = 'alphabetic';

  return { canvas, ctx, kind };
}

function chip(ctx, x, y, text, color) {
  ctx.font = '500 20px BotText';
  const w = ctx.measureText(text).width + 30;
  rrect(ctx, x, y, w, 36, 18);
  ctx.fillStyle = alpha(color, 0.16);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = alpha(color, 0.7);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 15, y + 19);
  ctx.textBaseline = 'alphabetic';
  return x + w + 12;
}

// Roblox version banner. kind: live | future | rollback | overview
async function roblox({ kind = 'live', platform, version, build, previous, dateText }) {
  if (!lib) return null;
  try {
    const { canvas, ctx, kind: k } = base(kind);
    ctx.fillStyle = '#8b95a7';
    ctx.font = '500 24px BotText';
    ctx.fillText(`ROBLOX  /  ${String(platform).toUpperCase()}`, 48, 132);

    ctx.fillStyle = '#ffffff';
    fit(ctx, version, 'BotBold', 640, 56, 30);
    ctx.fillText(version, 48, 200);

    let y = 246;
    if (build && build !== version) {
      ctx.fillStyle = k.color;
      ctx.font = '500 26px BotText';
      ctx.fillText(`build ${build}`, 48, y);
      y += 38;
    }
    if (previous) {
      ctx.fillStyle = '#5f6b7e';
      ctx.font = '500 22px BotText';
      ctx.fillText(`from ${previous}`, 48, y);
      y += 34;
    }
    if (dateText) {
      ctx.fillStyle = '#5f6b7e';
      ctx.font = '500 20px BotText';
      ctx.fillText(dateText, 48, Math.min(y + 4, H - 22));
    }
    return await canvas.encode('png');
  } catch (e) { console.error('Banner error:', e.message); return null; }
}

// Exploit banner. chips: [{ text, color }]
async function exploit({ kind = 'exploit', name, version, sub, chips = [] }) {
  if (!lib) return null;
  try {
    const { canvas, ctx, kind: k } = base(kind);
    ctx.fillStyle = '#8b95a7';
    ctx.font = '500 24px BotText';
    ctx.fillText(sub ?? 'EXECUTOR', 48, 132);

    ctx.fillStyle = '#ffffff';
    fit(ctx, name, 'BotBold', 640, 70, 34);
    ctx.fillText(name, 48, 204);

    if (version) {
      ctx.fillStyle = k.color;
      ctx.font = '800 38px BotBold';
      ctx.fillText(version, 48, 256);
    }
    let x = 48;
    for (const c of chips.slice(0, 4)) x = chip(ctx, x, 280, c.text, c.color ?? '#8b95a7');
    return await canvas.encode('png');
  } catch (e) { console.error('Banner error:', e.message); return null; }
}

// Captcha image for /verification. Characters skip look-alikes (0/O, 1/I/L).
const CAPTCHA_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function captchaText(len = 5) {
  let s = '';
  for (let n = 0; n < len; n++) s += CAPTCHA_CHARS[Math.floor(Math.random() * CAPTCHA_CHARS.length)];
  return s;
}

async function captcha(text) {
  if (!lib) return null;
  try {
    ensureFonts();
    const w = 420, h = 150;
    const canvas = lib.createCanvas(w, h);
    const ctx = canvas.getContext('2d');
    const r = (a, b) => a + Math.random() * (b - a);
    ctx.fillStyle = '#10151f';
    ctx.fillRect(0, 0, w, h);
    for (let n = 0; n < 700; n++) {
      ctx.fillStyle = `rgba(255,255,255,${r(0.03, 0.12)})`;
      ctx.fillRect(r(0, w), r(0, h), 2, 2);
    }
    const colors = ['#3ddc84', '#4da3ff', '#ffd24d', '#ff6b81', '#b388ff', '#ffb347'];
    const step = (w - 80) / text.length;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    [...text].forEach((ch, n) => {
      ctx.save();
      ctx.translate(40 + step * n + step / 2, h / 2 + r(-14, 14));
      ctx.rotate(r(-0.45, 0.45));
      ctx.font = `800 ${Math.round(r(58, 74))}px BotBold`;
      ctx.fillStyle = colors[Math.floor(Math.random() * colors.length)];
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    });
    for (let n = 0; n < 6; n++) {
      ctx.strokeStyle = `rgba(255,255,255,${r(0.25, 0.5)})`;
      ctx.lineWidth = r(1.5, 3);
      ctx.beginPath();
      ctx.moveTo(r(0, w), r(0, h));
      ctx.bezierCurveTo(r(0, w), r(0, h), r(0, w), r(0, h), r(0, w), r(0, h));
      ctx.stroke();
    }
    return await canvas.encode('png');
  } catch (e) { console.error('Captcha error:', e.message); return null; }
}

module.exports = { roblox, exploit, captcha, captchaText, available: () => !!lib };