'use strict';
const path = require('path');
const { randomInt } = require('crypto');
let lib;
try { lib = require('@napi-rs/canvas'); } catch { /* Text cards still work without canvas. */ }
let fontsReady = false;
function ensureFonts() {
  if (fontsReady || !lib) return;
  fontsReady = true;
  try {
    const dir = path.join(path.dirname(require.resolve('@fontsource/inter/package.json')), 'files');
    lib.GlobalFonts.registerFromPath(path.join(dir, 'inter-latin-800-normal.woff'), 'BotBold');
    lib.GlobalFonts.registerFromPath(path.join(dir, 'inter-latin-500-normal.woff'), 'BotText');
  } catch (error) { console.error('Banner fonts unavailable:', error.message); }
}

// Deliberately achromatic. No stripes, status colors, glows or ornamental art.
const W = 1100, H = 320;
const ink = '#f2f2f2', muted = '#a3a3a3', rule = '#363636';
const labels = {
  live: 'Live update', future: 'Future build', rollback: 'Rollback', overview: 'Version overview',
  exploit: 'Executor update', status: 'Status changes', tracking: 'Tracking enabled', compare: 'Comparison',
};
const clean = value => String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim();
function line(ctx, x, y, w) {
  ctx.fillStyle = rule;
  ctx.fillRect(x, y, w, 1);
}
function write(ctx, value, x, y, width, size = 48, { bold = false, color = ink, min = 22 } = {}) {
  let text = clean(value);
  const family = bold ? 'BotBold, sans-serif' : 'BotText, sans-serif';
  ctx.font = `${size}px ${family}`;
  while (ctx.measureText(text).width > width && size > min) ctx.font = `${--size}px ${family}`;
  if (ctx.measureText(text).width > width) {
    const chars = Array.from(text);
    while (chars.length && ctx.measureText(chars.join('') + '…').width > width) chars.pop();
    text = chars.join('') + '…';
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}
function base(label) {
  ensureFonts();
  const canvas = lib.createCanvas(W, H), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#181818';
  ctx.fillRect(0, 0, W, H);
  write(ctx, label, 48, 52, W - 96, 20, { color: muted });
  line(ctx, 48, 78, W - 96);
  return { canvas, ctx };
}
async function render(label, draw) {
  if (!lib) return null;
  try {
    const { canvas, ctx } = base(label);
    await draw(ctx);
    return await canvas.encode('png');
  } catch (error) { console.error('Banner error:', error.message); return null; }
}

async function roblox({ kind = 'live', platform, version, build, previous, dateText }) {
  return render(`${labels[kind] ?? labels.live}  /  Roblox`, ctx => {
    write(ctx, platform, 48, 129, 1004, 24, { color: muted });
    write(ctx, version, 46, 204, 1004, 68, { bold: true, min: 32 });
    line(ctx, 48, 240, 1004);
    const detail = [previous && `Previously ${previous}`, build && build !== version && `Build ${build}`, dateText].filter(Boolean).join('  ·  ');
    write(ctx, detail || 'Version feed · WEAO', 48, 283, 1004, 19, { color: muted, min: 16 });
  });
}
async function exploit({ kind = 'exploit', name, version, sub, chips = [] }) {
  return render(labels[kind] ?? labels.exploit, ctx => {
    write(ctx, sub ?? 'Executor', 48, 127, 1004, 21, { color: muted });
    write(ctx, name, 46, 200, version ? 700 : 1004, 66, { bold: true, min: 30 });
    if (version) write(ctx, version, 790, 196, 262, 32, { bold: true });
    line(ctx, 48, 240, 1004);
    write(ctx, chips.map(c => c.text).join('  ·  ') || 'Updates from WEAO', 48, 283, 1004, 21, { color: muted, min: 16 });
  });
}
async function versus({ nameA, nameB, statusA, statusB }) {
  return render('Side by side', ctx => {
    line(ctx, 550, 109, 1);
    ctx.fillStyle = rule;
    ctx.fillRect(550, 110, 1, 158);
    write(ctx, nameA, 48, 179, 450, 54, { bold: true, min: 26 });
    write(ctx, nameB, 600, 179, 452, 54, { bold: true, min: 26 });
    write(ctx, statusA, 48, 238, 450, 22, { color: muted });
    write(ctx, statusB, 600, 238, 452, 22, { color: muted });
  });
}
async function welcome({ userName, serverName, avatarUrl, count }) {
  return render('Welcome in.', async ctx => {
    const ax = 48, ay = 116, size = 144;
    let avatar;
    if (avatarUrl) {
      try {
        const response = await fetch(avatarUrl, { signal: AbortSignal.timeout(5000) });
        if (response.ok) avatar = await lib.loadImage(Buffer.from(await response.arrayBuffer()));
      } catch { /* Use a monogram if Discord's image service is unavailable. */ }
    }
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(ax, ay, size, size, 20);
    ctx.clip();
    ctx.fillStyle = '#303030';
    ctx.fillRect(ax, ay, size, size);
    if (avatar) {
      // Make the avatar monochrome too, rather than introducing an accidental accent.
      const tile = lib.createCanvas(size, size), tc = tile.getContext('2d');
      tc.drawImage(avatar, 0, 0, size, size);
      const pixels = tc.getImageData(0, 0, size, size);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const gray = Math.round(pixels.data[i] * 0.2126 + pixels.data[i + 1] * 0.7152 + pixels.data[i + 2] * 0.0722);
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = gray;
      }
      tc.putImageData(pixels, 0, 0);
      ctx.drawImage(tile, ax, ay);
    } else {
      ctx.textAlign = 'center';
      write(ctx, Array.from(clean(userName))[0]?.toUpperCase() || '?', ax + size / 2, ay + 97, size, 68, { bold: true });
      ctx.textAlign = 'left';
    }
    ctx.restore();
    write(ctx, userName, 230, 178, 822, 62, { bold: true, min: 28 });
    write(ctx, serverName, 232, 224, 820, 27, { color: muted, min: 20 });
    write(ctx, `Member #${clean(count)}`, 232, 271, 820, 19, { color: muted });
  });
}

const CAPTCHA_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function captchaText(length = 5) {
  return Array.from({ length }, () => CAPTCHA_CHARS[randomInt(CAPTCHA_CHARS.length)]).join('');
}
async function captcha(value) {
  if (!lib) return null;
  try {
    ensureFonts();
    const canvas = lib.createCanvas(420, 150), ctx = canvas.getContext('2d');
    ctx.fillStyle = '#181818'; ctx.fillRect(0, 0, 420, 150);
    const chars = Array.from(clean(value)), step = 340 / Math.max(1, chars.length);
    for (let n = 0; n < 260; n++) {
      ctx.fillStyle = '#404040'; ctx.fillRect(randomInt(420), randomInt(150), 1, 1);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    chars.forEach((char, n) => {
      ctx.save(); ctx.translate(40 + step * (n + 0.5), 75 + randomInt(-9, 10));
      ctx.rotate(randomInt(-20, 21) / 100);
      ctx.font = `${randomInt(56, 67)}px BotBold, sans-serif`;
      ctx.fillStyle = ink; ctx.fillText(char, 0, 0); ctx.restore();
    });
    for (let n = 0; n < 4; n++) {
      ctx.strokeStyle = '#777777'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, randomInt(150));
      ctx.bezierCurveTo(120, randomInt(150), 300, randomInt(150), 420, randomInt(150)); ctx.stroke();
    }
    return await canvas.encode('png');
  } catch (error) { console.error('Captcha error:', error.message); return null; }
}
module.exports = { roblox, exploit, versus, welcome, captcha, captchaText, available: () => !!lib };
