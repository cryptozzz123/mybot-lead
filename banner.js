// Generates every banner image. Everything is drawn from scratch, no external images.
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
const MUTED = '#8d98ad';
const DIM = '#5f6b7e';

const KINDS = {
  live:     { label: 'LIVE UPDATE',      color: '#3ddc84' },
  future:   { label: 'FUTURE BUILD',     color: '#b388ff' },
  rollback: { label: 'ROLLBACK',         color: '#ffb347' },
  overview: { label: 'VERSION OVERVIEW', color: '#4da3ff' },
  exploit:  { label: 'EXPLOIT UPDATE',   color: '#ffd24d' },
  status:   { label: 'STATUS CHANGE',    color: '#ff6b81' },
  tracking: { label: 'TRACKING ON',      color: '#4da3ff' },
  compare:  { label: 'COMPARISON',       color: '#b388ff' },
};

const PLATFORM_GLYPH = { windows: 'WIN', macos: 'MAC', mac: 'MAC', ios: 'iOS', android: 'AND' };
const KIND_GLYPH = { status: '!', tracking: 'EX', compare: 'VS' };

// ------------------------------------------------------------
//  Drawing helpers
// ------------------------------------------------------------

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

function lighten(hex, t = 0.4) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.round(v + (255 - v) * t));
  return `rgb(${c.join(',')})`;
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

// Text with a soft colored glow behind it. Set ctx.fillStyle first.
function glowText(ctx, text, x, y, color, blur = 28, a = 0.55) {
  ctx.save();
  ctx.shadowColor = alpha(color, a);
  ctx.shadowBlur = blur;
  ctx.fillText(text, x, y);
  ctx.restore();
  ctx.fillText(text, x, y);
}

// Dark gradient background, accent glow, fading grid, accent bar and bottom hairline.
function paint(ctx, color, gx = 0.84, gy = 0.5) {
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#06080d');
  bg.addColorStop(1, '#0f1526');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * gx, H * gy, 0, W * gx, H * gy, 480);
  glow.addColorStop(0, alpha(color, 0.30));
  glow.addColorStop(0.5, alpha(color, 0.08));
  glow.addColorStop(1, alpha(color, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const corner = ctx.createRadialGradient(0, H, 0, 0, H, 420);
  corner.addColorStop(0, alpha(color, 0.10));
  corner.addColorStop(1, alpha(color, 0));
  ctx.fillStyle = corner;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 44) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); }
  for (let y = 0; y <= H; y += 44) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
  ctx.stroke();

  const shade = ctx.createLinearGradient(0, 0, W * 0.62, 0);
  shade.addColorStop(0, 'rgba(6,8,13,0.78)');
  shade.addColorStop(1, 'rgba(6,8,13,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);

  const edge = ctx.createLinearGradient(0, 0, 0, H);
  edge.addColorStop(0, color);
  edge.addColorStop(1, alpha(color, 0.25));
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 8, H);

  const line = ctx.createLinearGradient(0, 0, W, 0);
  line.addColorStop(0, alpha(color, 0.85));
  line.addColorStop(0.5, alpha(color, 0.15));
  line.addColorStop(1, alpha(color, 0));
  ctx.fillStyle = line;
  ctx.fillRect(0, H - 3, W, 3);
}

// Label pill with a glowing dot. Returns the x where the next element can start.
function pill(ctx, x, y, label, color) {
  ctx.font = '800 16px BotBold';
  const w = ctx.measureText(label).width + 58;
  const h = 36;
  rrect(ctx, x, y, w, h, 18);
  ctx.fillStyle = alpha(color, 0.14);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = alpha(color, 0.6);
  ctx.stroke();
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(x + 20, y + h / 2, 5, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + 36, y + h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
  return x + w + 12;
}

// Glass chip. Returns the x where the next chip can start.
function chip(ctx, x, y, text, color) {
  ctx.font = '500 20px BotText';
  const w = ctx.measureText(text).width + 32;
  rrect(ctx, x, y, w, 38, 19);
  ctx.fillStyle = alpha(color, 0.12);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = alpha(color, 0.55);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 16, y + 20);
  ctx.textBaseline = 'alphabetic';
  return x + w + 12;
}

// Nested glowing hexagons with a solid core. glyph = short text inside the core.
function hexArt(ctx, cx, cy, color, glyph, { scale = 1, fade = 1 } = {}) {
  [[150, 0.07], [112, 0.14], [76, 0.26]].forEach(([r, a], n) => {
    hexagon(ctx, cx, cy, r * scale, Math.PI / 6 + n * 0.12);
    ctx.fillStyle = alpha(color, a * 0.5 * fade);
    ctx.fill();
    ctx.save();
    ctx.shadowColor = alpha(color, 0.6 * fade);
    ctx.shadowBlur = 22;
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = alpha(color, (a + 0.3) * fade);
    ctx.stroke();
    ctx.restore();
  });
  const g = ctx.createLinearGradient(cx - 50 * scale, cy - 50 * scale, cx + 50 * scale, cy + 50 * scale);
  g.addColorStop(0, lighten(color));
  g.addColorStop(1, color);
  hexagon(ctx, cx, cy, 46 * scale, Math.PI / 6);
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.shadowColor = alpha(color, 0.9);
  ctx.shadowBlur = 30;
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  if (glyph && fade >= 0.9) {
    ctx.fillStyle = '#0a0e16';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fit(ctx, glyph, 'BotBold', 62 * scale, 40 * scale, 16);
    ctx.fillText(glyph, cx, cy + 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}

function base(kindKey) {
  ensureFonts();
  const kind = KINDS[kindKey] ?? KINDS.live;
  const canvas = lib.createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  paint(ctx, kind.color);
  pill(ctx, 48, 40, kind.label, kind.color);
  return { canvas, ctx, kind };
}

// ------------------------------------------------------------
//  Banners
// ------------------------------------------------------------

// Roblox version banner. kind: live | future | rollback | overview
async function roblox({ kind = 'live', platform, version, build, previous, dateText }) {
  if (!lib) return null;
  try {
    const { canvas, ctx, kind: k } = base(kind);
    const plat = String(platform);
    hexArt(ctx, 905, 170, k.color, PLATFORM_GLYPH[plat.toLowerCase()] ?? plat.slice(0, 3).toUpperCase());

    ctx.fillStyle = MUTED;
    ctx.font = '500 22px BotText';
    ctx.fillText(`ROBLOX  /  ${plat.toUpperCase()}`, 50, 128);

    ctx.fillStyle = '#ffffff';
    fit(ctx, version, 'BotBold', 640, 92, 36);
    glowText(ctx, version, 48, 214, k.color);

    let x = 48;
    if (previous) x = chip(ctx, x, 244, `was ${previous}`, DIM);
    if (build && build !== version) x = chip(ctx, x, 244, `build ${build}`, k.color);
    if (dateText) {
      ctx.fillStyle = DIM;
      ctx.font = '500 18px BotText';
      ctx.fillText(dateText, 50, H - 28);
    }
    return await canvas.encode('png');
  } catch (e) { console.error('Banner error:', e.message); return null; }
}

// Exploit banner. chips: [{ text, color }]
async function exploit({ kind = 'exploit', name, version, sub, chips = [], glyph }) {
  if (!lib) return null;
  try {
    const { canvas, ctx, kind: k } = base(kind);
    const mono = glyph ?? KIND_GLYPH[kind] ?? String(name).trim().slice(0, 1).toUpperCase();
    hexArt(ctx, 905, 170, k.color, mono);

    ctx.fillStyle = MUTED;
    ctx.font = '500 22px BotText';
    ctx.fillText(sub ?? 'EXECUTOR', 50, 128);

    ctx.fillStyle = '#ffffff';
    fit(ctx, name, 'BotBold', 650, 82, 34);
    glowText(ctx, name, 48, 200, k.color);

    if (version) {
      ctx.fillStyle = k.color;
      ctx.font = '800 36px BotBold';
      glowText(ctx, version, 50, 245, k.color, 18, 0.45);
    }
    let x = 48;
    for (const c of chips.slice(0, 4)) x = chip(ctx, x, 284, c.text, c.color ?? MUTED);
    return await canvas.encode('png');
  } catch (e) { console.error('Banner error:', e.message); return null; }
}

// Two executors facing each other, used by /compare.
async function versus({ nameA, nameB, statusA, statusB, colorA = '#4da3ff', colorB = '#b388ff' }) {
  if (!lib) return null;
  try {
    const { canvas, ctx, kind: k } = base('compare');
    const ay = 142;
    const xa = 345;
    const xb = 755;
    const initial = (s) => String(s).trim().slice(0, 1).toUpperCase();
    hexArt(ctx, xa, ay, colorA, initial(nameA), { scale: 0.78 });
    hexArt(ctx, xb, ay, colorB, initial(nameB), { scale: 0.78 });

    ctx.save();
    ctx.setLineDash([7, 9]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.moveTo(xa + 112, ay);
    ctx.lineTo(550 - 44, ay);
    ctx.moveTo(550 + 44, ay);
    ctx.lineTo(xb - 112, ay);
    ctx.stroke();
    ctx.restore();

    const g = ctx.createLinearGradient(512, ay - 38, 588, ay + 38);
    g.addColorStop(0, lighten(k.color));
    g.addColorStop(1, k.color);
    ctx.save();
    ctx.shadowColor = alpha(k.color, 0.9);
    ctx.shadowBlur = 30;
    ctx.beginPath();
    ctx.arc(550, ay, 36, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#0a0e16';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 26px BotBold';
    ctx.fillText('VS', 550, ay + 2);
    ctx.textBaseline = 'alphabetic';

    for (const [name, status, color, x] of [[nameA, statusA, colorA, xa], [nameB, statusB, colorB, xb]]) {
      ctx.fillStyle = '#ffffff';
      fit(ctx, name, 'BotBold', 400, 42, 22);
      glowText(ctx, name, x, 292, color, 20, 0.45);
      if (status) {
        ctx.fillStyle = color;
        ctx.font = '500 20px BotText';
        ctx.fillText(status.toUpperCase(), x, 320);
      }
    }
    ctx.textAlign = 'left';
    return await canvas.encode('png');
  } catch (e) { console.error('Versus banner error:', e.message); return null; }
}

// Welcome image: glowing avatar ring, member name, server name and member number.
async function welcome({ userName, serverName, avatarUrl, count }) {
  if (!lib) return null;
  try {
    ensureFonts();
    const color = '#3ddc84';
    const canvas = lib.createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    paint(ctx, color, 0.2, 0.5);
    hexArt(ctx, 975, 170, color, null, { scale: 0.9, fade: 0.55 });

    const cx = 205;
    const cy = 170;
    // orbit
    ctx.save();
    ctx.setLineDash([3, 11]);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = alpha(color, 0.45);
    ctx.beginPath();
    ctx.arc(cx, cy, 138, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    for (const a of [0.7, 2.6, 4.4]) {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(cx + 138 * Math.cos(a), cy + 138 * Math.sin(a), 5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }

    let img = null;
    try {
      const res = await fetch(avatarUrl, { signal: AbortSignal.timeout(8000) });
      if (res.ok) img = await lib.loadImage(Buffer.from(await res.arrayBuffer()));
    } catch { /* falls back to the initial below */ }

    ctx.save();
    ctx.shadowColor = alpha(color, 0.8);
    ctx.shadowBlur = 36;
    ctx.beginPath();
    ctx.arc(cx, cy, 96, 0, Math.PI * 2);
    ctx.fillStyle = '#0c1018';
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 92, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (img) ctx.drawImage(img, cx - 92, cy - 92, 184, 184);
    else {
      ctx.fillStyle = alpha(color, 0.25);
      ctx.fillRect(cx - 92, cy - 92, 184, 184);
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 90px BotBold';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(userName).slice(0, 1).toUpperCase(), cx, cy + 4);
    }
    ctx.restore();

    const ring = ctx.createLinearGradient(cx - 96, cy - 96, cx + 96, cy + 96);
    ring.addColorStop(0, lighten(color, 0.5));
    ring.addColorStop(1, '#2bb6a3');
    ctx.beginPath();
    ctx.arc(cx, cy, 94, 0, Math.PI * 2);
    ctx.lineWidth = 6;
    ctx.strokeStyle = ring;
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    pill(ctx, 400, 48, 'WELCOME', color);

    ctx.fillStyle = '#ffffff';
    fit(ctx, userName, 'BotBold', 650, 74, 32);
    glowText(ctx, userName, 398, 176, color);

    ctx.fillStyle = MUTED;
    fit(ctx, `to ${serverName}`, 'BotText', 650, 32, 20);
    ctx.fillText(`to ${serverName}`, 400, 226);

    chip(ctx, 400, 262, `Member #${count}`, color);
    return await canvas.encode('png');
  } catch (e) { console.error('Welcome image error:', e.message); return null; }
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

module.exports = { roblox, exploit, versus, captcha, captchaText, welcome, available: () => !!lib };