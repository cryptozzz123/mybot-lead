// Roblox version watcher, exploit update watcher and the changelog lookup.
// Everything here talks to WEAO and posts into the channels picked with /roblox-channel and /exp-update.
const banner = require('./banner');

const DOMAINS = ['weao.xyz', 'whatexpsare.online', 'whatexploitsaretra.sh', 'weao.gg'];
const POLL_MS = 60 * 1000;
const RDD = 'https://rdd.weao.xyz/';

const PLATFORMS = {
  Windows: { label: 'Windows', desktop: true,  binary: 'WindowsPlayer', opt: 'windows' },
  Mac:     { label: 'macOS',   desktop: true,  binary: 'MacPlayer',     opt: 'macos' },
  iOS:     { label: 'iOS',     desktop: false, opt: 'ios' },
  Android: { label: 'Android', desktop: false, opt: 'android' },
};
const PKEYS = Object.keys(PLATFORMS);
const DESKTOP = PKEYS.filter(p => PLATFORMS[p].desktop);

module.exports = function createWatchers(ctx) {
  const {
    client, card, send, fail, store, code, ts, clip, bar,
    V2, EPHEMERAL, NO_PINGS, UA, PermissionFlagsBits, ButtonStyle, AttachmentBuilder, TextDisplayBuilder,
  } = ctx;

  const config = store('watch.json', {});   // { [guildId]: { roblox: {Windows: channelId, ...}, exploits: channelId } }
  const state = store('state.json', {});    // last seen WEAO data, shared by every server

  const health = { lastOk: null, lastError: null, backoffUntil: 0 };
  let exploitCache = [];                    // normalised list, used for /changelog autocomplete

  // ------------------------------------------------------------
  //  WEAO access
  // ------------------------------------------------------------

  async function weaoGet(endpoint) {
    let lastErr;
    for (const host of DOMAINS) {
      try {
        const res = await fetch(`https://${host}/api${endpoint}`, { headers: UA, signal: AbortSignal.timeout(10000) });
        if (res.status === 429) {
          let info = null;
          try { info = (await res.json())?.rateLimitInfo; } catch { /* no body */ }
          const e = new Error('rate_limited');
          e.code = 429;
          e.retryAfter = Number(info?.remainingTime) || 120;
          throw e;
        }
        if (res.status === 404) { const e = new Error('not_found'); e.code = 404; throw e; }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (e) {
        if (e.code === 429 || e.code === 404) throw e;
        lastErr = e;
      }
    }
    throw lastErr ?? new Error('WEAO unreachable');
  }

  function parseDate(s) {
    if (!s) return null;
    const n = Date.parse(String(s));
    return Number.isFinite(n) ? n : null;
  }

  const BUILD_RE = /^\d+\.\d+\.\d+\.\d+$/;
  function scanMeta(meta) {
    const out = { build: null, at: null, type: null };
    if (!meta || typeof meta !== 'object') return out;
    const walk = (o, depth) => {
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'string' && BUILD_RE.test(v) && !out.build) out.build = v;
        else if (typeof v === 'number' && v > 1e9 && v < 4e9 && !out.at) out.at = v * 1000;
        else if (typeof v === 'number' && v > 1e12 && v < 4e12 && !out.at) out.at = v;
        else if (k === 'type' && typeof v === 'string') out.type = v;
        else if (v && typeof v === 'object' && depth < 2) walk(v, depth + 1);
      }
    };
    walk(meta, 0);
    return out;
  }

  function normSet(json, platforms) {
    const out = {};
    if (!json || typeof json !== 'object') return out;
    for (const p of platforms) {
      const v = json[p];
      if (typeof v !== 'string' || !v) continue;
      const meta = scanMeta(json[`${p}Response`]);
      out[p] = {
        version: v,
        rawDate: json[`${p}Date`] ?? null,
        at: parseDate(json[`${p}Date`]) ?? meta.at,
        build: meta.build ?? (/^\d+\.\d+\.\d+/.test(v) ? v : null),
        type: meta.type,
      };
    }
    return out;
  }

  async function fetchVersions() {
    const [cur, fut, past] = await Promise.allSettled([
      weaoGet('/versions/current'), weaoGet('/versions/future'), weaoGet('/versions/past'),
    ]);
    if (cur.status === 'rejected') throw cur.reason;
    return {
      current: normSet(cur.value, PKEYS),
      future: fut.status === 'fulfilled' ? normSet(fut.value, DESKTOP) : null,
      past: past.status === 'fulfilled' ? normSet(past.value, DESKTOP) : null,
    };
  }

  function normExploit(d) {
    const title = String(d.title ?? d.name ?? d.displayName ?? 'Unknown');
    const link = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
    return {
      key: `${title.toLowerCase()}::${String(d.platform ?? '').toLowerCase()}`,
      title,
      version: d.version ?? null,
      updatedDate: d.updatedDate ?? d.updated ?? null,
      rbx: d.rbxversion ?? d.rbxVersion ?? d.robloxVersion ?? null,
      platform: d.platform ?? null,
      free: d.free,
      detected: !!d.detected,
      updateStatus: !!d.updateStatus,
      sunc: d.suncPercentage ?? null,
      unc: d.uncPercentage ?? null,
      raknet: d.raknet,
      decompiler: d.decompiler,
      website: link(d.websitelink ?? d.website),
      discord: link(d.discordlink ?? d.discord),
      tracker: d.trackerId ?? d.trackerID ?? null,
    };
  }

  async function fetchExploits() {
    const data = await weaoGet('/status/exploits');
    const all = Array.isArray(data) ? data : Object.values(data ?? {});
    const list = all.filter(e => e && typeof e === 'object' && (e.title || e.name)).map(normExploit);
    const used = new Map();
    for (const e of list) {
      const n = (used.get(e.key) ?? 0) + 1;
      used.set(e.key, n);
      if (n > 1) e.key = `${e.key}#${n}`;
    }
    if (list.length) exploitCache = list;
    return list;
  }

  // ------------------------------------------------------------
  //  Changelogs (works for every exploit WEAO tracks)
  // ------------------------------------------------------------

  function slugCandidates(title) {
    const set = new Set([
      title.toLowerCase().replace(/[^a-z0-9]/g, ''),
      title,
      title.toLowerCase().replace(/\s+/g, '-'),
      title.toLowerCase(),
    ]);
    return [...set].filter(Boolean);
  }

  async function fetchChangelogs(title) {
    for (const slug of slugCandidates(title)) {
      try {
        const j = await weaoGet(`/status/exploits/changelogs/${encodeURIComponent(slug)}`);
        if (j && Array.isArray(j.changelogs)) return j;
      } catch (e) {
        if (e.code === 429) throw e;
      }
    }
    return null;
  }

  function entryInfo(en) {
    if (typeof en === 'string') return { text: en, version: null, at: null };
    if (!en || typeof en !== 'object') return { text: null, version: null, at: null };
    let text = en.changelog ?? en.text ?? en.content ?? en.message ?? en.description ?? en.body ?? en.notes ?? en.changes ?? null;
    if (Array.isArray(text)) text = text.join('\n');
    if (typeof text !== 'string') {
      text = Object.values(en).filter(v => typeof v === 'string').sort((a, b) => b.length - a.length)[0] ?? null;
    }
    const rawAt = en.date ?? en.timestamp ?? en.createdAt ?? en.updatedAt ?? en.created_at ?? en.updatedDate ?? en.at ?? en.time ?? null;
    let at = typeof rawAt === 'number' ? (rawAt < 4e10 ? rawAt * 1000 : rawAt) : parseDate(rawAt);
    return { text, version: en.version ?? en.newVersion ?? en.exploitVersion ?? en.versionNumber ?? en.ver ?? null, at: at ?? null };
  }

  function pickEntries(entries, version, count = 1) {
    const infos = entries.map(entryInfo).filter(e => e.text);
    if (!infos.length) return [];
    const ordered = infos.some(e => e.at) ? [...infos].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)) : infos;
    if (version) {
      const m = ordered.find(e => e.version && String(e.version) === String(version));
      if (m) return [m, ...ordered.filter(e => e !== m)].slice(0, count);
    }
    return ordered.slice(0, count);
  }

  // ------------------------------------------------------------
  //  Links, formatting
  // ------------------------------------------------------------

  function downloadUrl(p, version, channel = 'LIVE') {
    const meta = PLATFORMS[p];
    if (meta.desktop) return `${RDD}?channel=${channel}&binaryType=${meta.binary}&version=${encodeURIComponent(version)}`;
    if (p === 'Android') return 'https://play.google.com/store/apps/details?id=com.roblox.client';
    return 'https://apps.apple.com/app/id431946152';
  }

  const when = (e) => (e?.at ? `${ts(e.at, 'f')} (${ts(e.at)})` : e?.rawDate ?? 'Unknown');
  const shortWhen = (e) => (e?.at ? new Date(e.at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC' : null);

  async function attach(buf, name) {
    return buf ? new AttachmentBuilder(buf, { name }) : null;
  }

  async function postTo(channelId, c, buf, name = 'update.png', roleId = null) {
    const channel = await client.channels.fetch(channelId);
    const file = await attach(buf, name);
    const components = roleId ? [new TextDisplayBuilder().setContent(`<@&${roleId}>`), c] : [c];
    await channel.send({
      components, files: file ? [file] : [], flags: V2,
      allowedMentions: roleId ? { parse: [], roles: [roleId] } : NO_PINGS,
    });
  }

  // ------------------------------------------------------------
  //  Roblox cards
  // ------------------------------------------------------------

  async function robloxCard(ev) {
    const p = ev.platform;
    const meta = PLATFORMS[p];
    const kind = ev.kind;
    const now = ev.now;
    const tags = { live: 'Roblox update', rollback: 'Rollback', future: 'Future build', overview: 'Roblox update' };
    const titles = {
      live: `Roblox updated on ${meta.label}`,
      rollback: `Roblox rolled back on ${meta.label}`,
      future: `New future build for ${meta.label}`,
    };
    const lines = {
      live: 'A new build is now live.',
      rollback: 'Roblox reverted to an earlier build. The current and previous versions are listed below.',
      future: 'An unreleased build appeared in the version feed. Its release date is not confirmed.',
    };

    const fields = [
      ['Version', code(now.version)],
      ...(now.build && now.build !== now.version ? [['Build', code(now.build)]] : []),
      ...(ev.previous ? [['Previous', code(ev.previous.version)]] : []),
      ['Released', when(now)],
      ['Channel', kind === 'future' ? 'Future / beta' : 'LIVE (public)'],
    ];

    const blocks = [];
    if (kind !== 'future' && meta.desktop) {
      const extra = [];
      if (ev.future) extra.push(`**Next up:** ${code(ev.future.version)}`);
      if (ev.past && kind !== 'rollback') extra.push(`**Last build:** ${code(ev.past.version)}`);
      if (extra.length) blocks.push(extra.join('\n'));
    }
    if (kind === 'future' && ev.live) blocks.push(`**Live right now:** ${code(ev.live.version)}`);

    const buttons = [];
    if (meta.desktop) {
      buttons.push({ label: kind === 'future' ? 'Download future build' : 'Download this build', url: downloadUrl(p, now.version, kind === 'future' ? 'LIVE' : 'LIVE') });
      if (ev.previous && kind !== 'future') buttons.push({ label: 'Download previous', url: downloadUrl(p, ev.previous.version) });
    } else {
      buttons.push({ label: p === 'Android' ? 'Google Play' : 'App Store', url: downloadUrl(p, now.version) });
    }
    buttons.push({ label: 'WEAO', url: 'https://weao.xyz' });

    const buf = await banner.roblox({
      kind, platform: meta.label, version: now.version,
      build: now.build, previous: ev.previous?.version, dateText: shortWhen(now),
    });
    return {
      buf,
      card: card({
        tag: tags[kind], title: titles[kind], body: lines[kind],
        image: buf ? 'attachment://update.png' : undefined,
        blocks, fields, buttons, footer: 'Powered by WEAO · checked every minute',
      }),
    };
  }

  async function overviewCard(p, snap) {
    const meta = PLATFORMS[p];
    const cur = snap.current[p];
    const fut = snap.future?.[p];
    const past = snap.past?.[p];
    const line = (icon, name, e) => (e
      ? `**${name}**\n${code(e.version)}${e.build && e.build !== e.version ? `  ·  build ${code(e.build)}` : ''}\n-# ${when(e)}`
      : `**${name}**\n-# Not available`);
    const blocks = [line('', 'Live', cur)];
    if (meta.desktop) {
      blocks.push(line('', 'Future', fut));
      blocks.push(line('', 'Past', past));
    }
    const buttons = [];
    if (meta.desktop) {
      if (cur) buttons.push({ label: 'Live', url: downloadUrl(p, cur.version) });
      if (fut) buttons.push({ label: 'Future', url: downloadUrl(p, fut.version) });
      if (past) buttons.push({ label: 'Past', url: downloadUrl(p, past.version) });
    } else {
      buttons.push({ label: p === 'Android' ? 'Google Play' : 'App Store', url: downloadUrl(p, cur?.version) });
    }
    buttons.push({ label: 'WEAO', url: 'https://weao.xyz' });

    const buf = cur ? await banner.roblox({
      kind: 'overview', platform: meta.label, version: cur.version, build: cur.build, dateText: shortWhen(cur),
    }) : null;
    return {
      buf,
      card: card({
        tag: 'Roblox update', title: `Tracking Roblox on ${meta.label}`,
        body: `Updates for ${meta.label}${meta.desktop ? ', future builds and rollbacks' : ''} will be posted here.`,
        image: buf ? 'attachment://update.png' : undefined,
        blocks, buttons, footer: 'Powered by WEAO · checked every minute',
      }),
    };
  }

  // ------------------------------------------------------------
  //  Exploit cards
  // ------------------------------------------------------------

  function exploitStatus(e) {
    if (!e.updateStatus) return { label: 'Outdated' };
    if (e.detected) return { label: 'Updated, but detected' };
    return { label: 'Online and undetected' };
  }

  async function exploitCard(e, prev, changelogText) {
    const st = exploitStatus(e);
    const meter = (v) => (v !== null && v !== undefined ? `${bar(Number(v), 100, 10)} ${code(`${v}%`)}` : null);
    const yn = (v) => (v === true ? 'Yes' : v === false ? 'No' : null);
    const fields = [
      ['New version', e.version ? code(e.version) : 'N/A'],
      ...(prev?.version && prev.version !== e.version ? [['Previous', code(prev.version)]] : []),
      ...(e.rbx ? [['Roblox build', code(e.rbx)]] : []),
      ['Updated', e.updatedDate ? (parseDate(e.updatedDate) ? `${ts(parseDate(e.updatedDate), 'f')} (${ts(parseDate(e.updatedDate))})` : e.updatedDate) : 'Just now'],
      ['Platform', e.platform ?? 'N/A'],
      ['Pricing', e.free ? 'Free' : 'Paid'],
      ['Detection', e.detected ? 'Detected' : 'Undetected'],
      ...(meter(e.sunc) ? [['sUNC', meter(e.sunc)]] : []),
      ...(meter(e.unc) ? [['UNC', meter(e.unc)]] : []),
      ...(yn(e.raknet) ? [['Raknet', yn(e.raknet)]] : []),
      ...(yn(e.decompiler) ? [['Decompiler', yn(e.decompiler)]] : []),
    ];
    const blocks = [];
    blocks.push(changelogText
      ? `**Changelog**\n\`\`\`\n${clip(changelogText.replace(/`/g, "'"), 900)}\n\`\`\``
      : '**Changelog**\n-# No changelog published for this update yet. Try `/changelog` later.');
    const buttons = [];
    if (e.website) buttons.push({ label: 'Website', url: e.website });
    if (e.discord) buttons.push({ label: 'Discord', url: e.discord });
    buttons.push({ label: 'WEAO', url: 'https://weao.xyz' });

    const buf = await banner.exploit({
      kind: 'exploit', name: e.title, version: e.version ? (/^v/i.test(e.version) ? e.version : `v${e.version}`) : null,
      sub: `EXECUTOR  /  ${String(e.platform ?? 'UNKNOWN').toUpperCase()}`,
      chips: [
        { text: st.label.split(',')[0] },
        { text: e.detected ? 'Detected' : 'Undetected' },
        { text: e.free ? 'Free' : 'Paid' },
      ],
    });
    return {
      buf,
      card: card({
        tag: 'Exploit update', title: `${e.title} updated${e.platform ? ` on ${e.platform}` : ''}`,
        body: `**${st.label}**`,
        image: buf ? 'attachment://update.png' : undefined,
        blocks, fields, buttons, footer: 'Powered by WEAO · checked every minute',
      }),
    };
  }

  async function statusCard(changes) {
    const groups = [
      ['Went outdated', changes.outdated],
      ['Back online', changes.online],
      ['Now detected', changes.detected],
      ['No longer detected', changes.undetected],
    ].filter(([, l]) => l.length);
    const total = groups.reduce((n, [, l]) => n + l.length, 0);
    const buf = await banner.exploit({
      kind: 'status', name: 'Status changes', version: `${total} executor${total === 1 ? '' : 's'}`,
      sub: 'WEAO STATUS TRACKER',
      chips: groups.slice(0, 3).map(([h, l]) => ({ text: `${l.length} ${h.toLowerCase()}` })),
    });
    return {
      buf,
      card: card({
        tag: 'Exploit update', title: 'Executor status changes',
        body: 'These executors changed status since the last check.',
        image: buf ? 'attachment://update.png' : undefined,
        blocks: groups.map(([h, l]) => `**${h}** (${l.length})\n${clip(l.map(e => e.title).join(', '), 700)}`),
        buttons: [{ label: 'WEAO', url: 'https://weao.xyz' }],
        footer: 'Powered by WEAO · use /changelog to read what changed',
      }),
    };
  }

  async function exploitOverviewCard(list) {
    const groups = [
      ['Online and undetected', list.filter(e => e.updateStatus && !e.detected), 'online'],
      ['Updated, but detected', list.filter(e => e.updateStatus && e.detected), 'detected'],
      ['Outdated', list.filter(e => !e.updateStatus), 'outdated'],
    ].filter(([, l]) => l.length);
    const buf = await banner.exploit({
      kind: 'tracking', name: 'Exploit tracker', version: `${list.length} executors`,
      sub: 'TRACKING ENABLED',
      chips: groups.map(([, l, tag]) => ({ text: `${l.length} ${tag}` })),
    });
    return {
      buf,
      card: card({
        tag: 'Exploit update', title: 'Tracking exploit updates',
        body: 'Updates and changelogs will be posted here. Here’s the current status.',
        image: buf ? 'attachment://update.png' : undefined,
        blocks: groups.map(([h, l]) => `**${h}** (${l.length})\n${clip(l.map(e => e.title).join(', '), 800)}`),
        buttons: [{ label: 'WEAO', url: 'https://weao.xyz' }],
        footer: 'Powered by WEAO · checked every minute',
      }),
    };
  }

  // ------------------------------------------------------------
  //  Delivery
  // ------------------------------------------------------------

  const guildCfg = (id) => (config.data[id] ??= {});

  async function deliver(channelId, rendered, onDead, roleId = null) {
    try {
      await postTo(channelId, rendered.card, rendered.buf, 'update.png', roleId);
      return true;
    } catch (e) {
      console.error(`Could not post to ${channelId}: ${e.message}`);
      if (e.code === 10003 && onDead) onDead();
      return false;
    }
  }

  async function dispatchRoblox(ev) {
    const rendered = await robloxCard(ev);
    for (const cfg of Object.values(config.data)) {
      const ch = cfg.roblox?.[ev.platform];
      if (!ch) continue;
      await deliver(ch, rendered, () => { delete cfg.roblox[ev.platform]; config.save(); });
    }
  }

  // ------------------------------------------------------------
  //  Pollers
  // ------------------------------------------------------------

  const hasWatchers = (kind) => Object.values(config.data).some(c => (kind === 'roblox' ? Object.keys(c.roblox ?? {}).length : c.exploits));

  function diffVersions(prev, fresh) {
    const events = [];
    state.data.history ??= {};
    for (const p of PKEYS) {
      const nc = fresh.current[p];
      const pc = prev.current?.[p];
      const hist = (state.data.history[p] ??= pc ? [pc.version] : []);
      if (nc && pc && nc.version !== pc.version) {
        // Rollbacks only exist on desktop. Mobile stores never roll back, so a change there is always an update.
        const rollback = DESKTOP.includes(p) && (hist.slice(0, -1).includes(nc.version) || prev.past?.[p]?.version === nc.version);
        events.push({
          kind: rollback ? 'rollback' : 'live', platform: p, now: nc, previous: pc,
          future: fresh.future?.[p] ?? prev.future?.[p], past: fresh.past?.[p] ?? prev.past?.[p],
        });
      }
      if (nc && hist[hist.length - 1] !== nc.version) { hist.push(nc.version); if (hist.length > 8) hist.shift(); }
      if (DESKTOP.includes(p) && fresh.future?.[p] && prev.future?.[p] && fresh.future[p].version !== prev.future[p].version) {
        events.push({ kind: 'future', platform: p, now: fresh.future[p], previous: prev.future[p], live: nc ?? pc });
      }
    }
    return events;
  }

  // "2.747.1480" vs "2.746.1264" -> positive when a is newer.
  function cmpVer(a, b) {
    const x = String(a).split('.').map(Number);
    const y = String(b).split('.').map(Number);
    for (let n = 0; n < Math.max(x.length, y.length); n++) {
      const d = (x[n] || 0) - (y[n] || 0);
      if (d) return d;
    }
    return 0;
  }

  // WEAO sometimes flips between two versions from one poll to the next (different CDN nodes / regions).
  // A change only counts once it shows up on several polls in a row, and mobile never goes backwards.
  const CONFIRM_VER = { desktop: 2, mobile: 3 };
  function confirmCurrent(prevCur, freshCur) {
    const pend = (state.data.pendingVer ??= {});
    const out = { ...(prevCur ?? {}) };
    for (const p of PKEYS) {
      const nc = freshCur[p];
      if (!nc) continue;
      const pc = prevCur?.[p];
      if (!pc || nc.version === pc.version) { delete pend[p]; out[p] = nc; continue; }
      const desktop = PLATFORMS[p].desktop;
      if (!desktop && cmpVer(nc.version, pc.version) <= 0) { delete pend[p]; continue; }
      pend[p] = pend[p]?.v === nc.version ? { v: nc.version, n: pend[p].n + 1 } : { v: nc.version, n: 1 };
      if (pend[p].n >= (desktop ? CONFIRM_VER.desktop : CONFIRM_VER.mobile)) { out[p] = nc; delete pend[p]; }
    }
    return out;
  }

  async function checkVersions() {
    if (!hasWatchers('roblox')) return;
    const fresh = await fetchVersions();
    const prev = state.data.versions;
    const merged = {
      current: prev ? confirmCurrent(prev.current, fresh.current) : { ...fresh.current },
      future: { ...(prev?.future ?? {}), ...(fresh.future ?? {}) },
      past: { ...(prev?.past ?? {}), ...(fresh.past ?? {}) },
    };
    if (!prev) {
      state.data.versions = merged;
      state.data.history = Object.fromEntries(PKEYS.filter(p => merged.current[p]).map(p => [p, [merged.current[p].version]]));
      state.save();
      return;
    }
    const events = diffVersions(prev, { current: merged.current, future: merged.future, past: merged.past });
    state.data.versions = merged;
    state.save();
    for (const ev of events) {
      try { await dispatchRoblox(ev); } catch (e) { console.error('Roblox dispatch failed:', e); }
    }
  }

  // ----- exploit change detection -----
  const CONFIRM = 2;                 // a change must show up on this many polls in a row before it counts
  const HOLD_MS = 4 * 60 * 1000;     // how long an update waits for its changelog before posting without one
  const MAX_CARDS = 6;               // cards per minute, the rest wait in the queue

  const verNorm = (v) => (v == null ? '' : String(v).trim().toLowerCase().replace(/^v(?=\d)/, ''));
  const hashText = (t) => { let h = 5381; for (let n = 0; n < t.length; n++) h = ((h * 33) ^ t.charCodeAt(n)) >>> 0; return h.toString(36); };
  const snap = (e) => ({ title: e.title, version: e.version, updatedDate: e.updatedDate, updateStatus: e.updateStatus, detected: e.detected });

  function seedExploits(list) {
    state.data.exploits = Object.fromEntries(list.map(e => [e.key, snap(e)]));
    state.data.announced = Object.fromEntries(list.map(e => [e.key, e.version ? [verNorm(e.version)] : []]));
    state.data.pending = {};
    state.save();
  }

  // Compares the fresh list with the last confirmed one. Only a changed *version* counts as an update,
  // a date moving on its own never does, a version that was already announced is never announced again,
  // and every change has to repeat on consecutive polls so a flickering API cannot spam the channel.
  function processExploits(list) {
    const prev = state.data.exploits ?? {};
    const pend = (state.data.pending ??= {});
    const ann = (state.data.announced ??= {});
    const next = {};
    const updates = [];
    const changes = { outdated: [], online: [], detected: [], undetected: [] };

    for (const e of list) {
      const old = prev[e.key];
      if (!old) { next[e.key] = snap(e); ann[e.key] = e.version ? [verNorm(e.version)] : []; continue; }
      const p = (pend[e.key] ??= {});
      const seen = (ann[e.key] ??= []);
      if (old.version && !seen.includes(verNorm(old.version))) seen.push(verNorm(old.version));

      let { version, updatedDate, updateStatus, detected } = old;
      let updated = false;

      if (e.version && verNorm(e.version) !== verNorm(old.version)) {
        p.ver = p.ver?.v === e.version ? { v: e.version, n: p.ver.n + 1 } : { v: e.version, n: 1 };
        if (p.ver.n >= CONFIRM) {
          if (!seen.includes(verNorm(e.version))) {
            updates.push({ e, old: { version: old.version } });
            updated = true;
            seen.push(verNorm(e.version));
            if (seen.length > 8) seen.shift();
          }
          version = e.version;
          updatedDate = e.updatedDate ?? updatedDate;
          delete p.ver;
        }
      } else {
        delete p.ver;
        if (e.version) version = e.version;
        updatedDate = e.updatedDate ?? updatedDate;
      }

      if (e.updateStatus !== old.updateStatus || e.detected !== old.detected) {
        p.st = p.st && p.st.u === e.updateStatus && p.st.d === e.detected ? { ...p.st, n: p.st.n + 1 } : { u: e.updateStatus, d: e.detected, n: 1 };
        if (p.st.n >= CONFIRM) {
          if (!updated) {
            if (old.updateStatus && !e.updateStatus) changes.outdated.push(e);
            else if (!old.updateStatus && e.updateStatus) changes.online.push(e);
            if (old.detected !== e.detected) (e.detected ? changes.detected : changes.undetected).push(e);
          }
          updateStatus = e.updateStatus;
          detected = e.detected;
          delete p.st;
        }
      } else delete p.st;

      if (!p.ver && !p.st) delete pend[e.key];
      next[e.key] = { title: e.title, version, updatedDate, updateStatus, detected };
    }
    state.data.exploits = { ...prev, ...next };
    return { updates, changes };
  }

  async function broadcastExploit(rendered) {
    for (const cfg of Object.values(config.data)) {
      if (!cfg.exploits) continue;
      await deliver(cfg.exploits, rendered, () => { delete cfg.exploits; config.save(); }, cfg.exploitsRole ?? null);
    }
  }

  async function checkExploits() {
    if (!hasWatchers('exploits')) return;
    const list = await fetchExploits();
    if (!list.length) return;
    try { state.reload?.(); } catch { /* keep memory copy */ }
    if (!state.data.exploits) { seedExploits(list); return; }
    const { updates, changes } = processExploits(list);
    for (const { e, old } of updates) console.log(`[exploit-update] ${e.title} ${e.platform ?? ''} ${old.version} -> ${e.version} (pid ${process.pid})`);
    const queue = (state.data.queue ??= []);
    for (const { e, old } of updates) queue.push({ key: e.key, e, old, firstAt: Date.now() });
    state.save();
    if (Object.values(changes).some(l => l.length)) {
      try { await broadcastExploit(await statusCard(changes)); } catch (err) { console.error('Status card failed:', err); }
    }
  }

  // The changelog entry that belongs to this update, or null if it is not published yet.
  function freshEntry(j, item) {
    const infos = (j.changelogs ?? []).map(entryInfo).filter(x => x.text);
    if (!infos.length) return null;
    const v = verNorm(item.e.version);
    const byVersion = infos.find(x => x.version && verNorm(x.version) === v);
    if (byVersion) return byVersion;
    if (infos.some(x => x.version)) return null;            // entries carry versions, none is ours yet
    const dated = infos.filter(x => x.at).sort((a, b) => b.at - a.at);
    if (dated.length) {
      const ref = parseDate(item.e.updatedDate) ?? item.firstAt;
      return dated[0].at >= ref - 6 * 3600 * 1000 ? dated[0] : null;
    }
    const known = new Set(state.data.sigs?.[item.key] ?? []);
    const fresh = infos.filter(x => !known.has(hashText(x.text)));
    if (!fresh.length) return null;
    return known.size ? fresh[0] : infos[0];
  }

  function rememberChangelog(key, j) {
    if (!j) return;
    (state.data.sigs ??= {})[key] = (j.changelogs ?? []).map(entryInfo).filter(x => x.text).map(x => hashText(x.text)).slice(0, 40);
  }

  // Sends queued updates once their changelog exists, or after HOLD_MS without one.
  async function processQueue() {
    const queue = state.data.queue;
    if (!queue?.length) return;
    const keep = [];
    const cache = new Map();
    let sent = 0;
    let n = 0;
    try {
      for (; n < queue.length; n++) {
        const item = queue[n];
        if (sent >= MAX_CARDS) { keep.push(item); continue; }
        if (!cache.has(item.e.title)) cache.set(item.e.title, await fetchChangelogs(item.e.title));
        const j = cache.get(item.e.title);
        const entry = j ? freshEntry(j, item) : null;
        if (!entry && Date.now() - item.firstAt < HOLD_MS) { keep.push(item); continue; }
        try { await broadcastExploit(await exploitCard(item.e, item.old, entry?.text ?? null)); }
        catch (err) { console.error('Exploit card failed:', err); }
        rememberChangelog(item.key, j);
        sent++;
      }
    } catch (err) {
      keep.push(...queue.slice(n));
      state.data.queue = keep;
      state.save();
      throw err;
    }
    state.data.queue = keep;
    state.save();
  }

  let running = false;
  async function tick() {
    if (running || Date.now() < health.backoffUntil) return;
    running = true;
    try {
      health.lastError = null;
      for (const job of [checkVersions, checkExploits, processQueue]) {
        try { await job(); health.lastOk = Date.now(); }
        catch (e) {
          if (e.code === 429) {
            health.backoffUntil = Date.now() + (e.retryAfter ?? 120) * 1000;
            health.lastError = 'Rate limited by WEAO';
            break;
          }
          health.lastError = e.message;
          console.error(`${job.name} failed:`, e.message);
        }
      }
    } finally { running = false; }
  }

  function start() {
    setTimeout(tick, 5000);
    setInterval(tick, POLL_MS);
  }

  // ------------------------------------------------------------
  //  Slash commands
  // ------------------------------------------------------------

  const NEEDED = [
    [PermissionFlagsBits.ViewChannel, 'View Channel'],
    [PermissionFlagsBits.SendMessages, 'Send Messages'],
    [PermissionFlagsBits.AttachFiles, 'Attach Files'],
  ];

  async function missingPerms(i, channel) {
    const me = await i.guild.members.fetchMe();
    const perms = channel.permissionsFor(me);
    if (!perms) return ['View Channel'];
    return NEEDED.filter(([flag]) => !perms.has(flag)).map(([, n]) => n);
  }

  const commands = {
    async 'roblox-channel'(i) {
      const picks = PKEYS.map(p => [p, i.options.getChannel(PLATFORMS[p].opt)]).filter(([, c]) => c);
      const off = i.options.getBoolean('off');
      const cfg = guildCfg(i.guildId);
      cfg.roblox ??= {};

      if (off) {
        const targets = picks.length ? picks.map(([p]) => p) : Object.keys(cfg.roblox);
        if (!targets.length) return fail(i, 'Nothing is configured, so there is nothing to turn off.');
        for (const p of targets) delete cfg.roblox[p];
        config.save();
        return send(i, card({
          tag: 'Setup', title: 'Roblox updates turned off',
          body: `Stopped tracking: ${targets.map(p => PLATFORMS[p].label).join(', ')}.`,
        }), { ephemeral: true });
      }

      if (!picks.length) {
        const lines = PKEYS.map(p => [`${PLATFORMS[p].label}`, cfg.roblox[p] ? `<#${cfg.roblox[p]}>` : '`not set`']);
        return send(i, card({
          tag: 'Setup', title: 'Roblox update channels',
          body: 'Pick a channel per platform to get a message whenever Roblox updates there.',
          fields: [...lines, ['Watcher', health.lastError ? `${health.lastError}` : health.lastOk ? `last check ${ts(health.lastOk)}` : 'waiting for first check']],
          footer: 'Example: /roblox-channel windows:#roblox-updates ios:#mobile-updates',
        }), { ephemeral: true });
      }

      await i.deferReply({ flags: EPHEMERAL });
      let snap;
      try { snap = await fetchVersions(); }
      catch (e) { return fail(i, e.code === 429 ? 'WEAO is rate limiting me right now. Try again in a couple of minutes.' : 'Could not reach WEAO, so I cannot verify the setup. Nothing was saved.'); }

      const results = [];
      for (const [p, channel] of picks) {
        const label = PLATFORMS[p].label;
        if (!channel.isTextBased() || channel.isVoiceBased?.()) { results.push(`Failed: **${label}**: ${channel} is not a text channel.`); continue; }
        const missing = await missingPerms(i, channel);
        if (missing.length) { results.push(`Failed: **${label}**: I'm missing **${missing.join(', ')}** in ${channel}.`); continue; }
        if (!snap.current[p]) { results.push(`Failed: **${label}**: WEAO returned no version for this platform right now.`); continue; }
        try {
          const rendered = await overviewCard(p, snap);
          await postTo(channel.id, rendered.card, rendered.buf, 'update.png');
          cfg.roblox[p] = channel.id;
          results.push(`OK: **${label}**: overview sent to ${channel}.`);
        } catch (e) {
          console.error('Setup post failed:', e.message);
          results.push(`Failed: **${label}**: could not post in ${channel} (${e.message}).`);
        }
      }
      config.save();

      // Seed the baseline for newly watched platforms so the first poll does not fire a fake "update".
      const prev = (state.data.versions ??= { current: {}, future: {}, past: {} });
      state.data.history ??= {};
      for (const [p] of picks) {
        if (cfg.roblox[p] && !prev.current[p] && snap.current[p]) {
          prev.current[p] = snap.current[p];
          if (snap.future?.[p]) prev.future[p] = snap.future[p];
          if (snap.past?.[p]) prev.past[p] = snap.past[p];
          state.data.history[p] = [snap.current[p].version];
        }
      }
      state.save();

      const ok = results.filter(r => r.startsWith('OK:')).length;
      return send(i, card({
        tag: 'Setup', title: ok === results.length ? 'Roblox updates are live' : ok ? 'Partly set up' : 'Setup failed',
        body: results.join('\n'),
        footer: ok ? 'You will get a message in each channel on every Roblox update, future build and rollback' : 'Fix the issues above and run the command again',
      }));
    },

    async 'exp-update'(i) {
      const channel = i.options.getChannel('channel');
      const role = i.options.getRole('role');
      const off = i.options.getBoolean('off');
      const cfg = guildCfg(i.guildId);

      if (off) {
        if (!cfg.exploits) return fail(i, 'Exploit updates are not turned on here.');
        delete cfg.exploits;
        delete cfg.exploitsRole;
        config.save();
        return send(i, card({ tag: 'Setup', title: 'Exploit updates turned off', body: 'No more exploit update messages will be sent.' }), { ephemeral: true });
      }

      if (!channel && role) {
        if (!cfg.exploits) return fail(i, 'Pick a channel first: /exp-update channel:#your-channel role:@role');
        cfg.exploitsRole = role.id;
        config.save();
        return send(i, card({ tag: 'Setup', title: 'Ping role updated', body: `Exploit updates in <#${cfg.exploits}> will now ping ${role}.` }), { ephemeral: true });
      }

      if (!channel) {
        return send(i, card({
          tag: 'Setup', title: 'Exploit update channel',
          body: 'Pick a channel to get a message whenever an executor updates, with its changelog.',
          fields: [
            ['Channel', cfg.exploits ? `<#${cfg.exploits}>` : '`not set`'],
            ['Ping role', cfg.exploitsRole ? `<@&${cfg.exploitsRole}>` : '`none`'],
            ['Watcher', health.lastError ? `${health.lastError}` : health.lastOk ? `last check ${ts(health.lastOk)}` : 'waiting for first check'],
          ],
          footer: 'Example: /exp-update channel:#exploit-updates role:@Exploit Update',
        }), { ephemeral: true });
      }

      await i.deferReply({ flags: EPHEMERAL });
      if (!channel.isTextBased() || channel.isVoiceBased?.()) return fail(i, `${channel} is not a text channel.`);
      const missing = await missingPerms(i, channel);
      if (missing.length) return fail(i, `I'm missing **${missing.join(', ')}** in ${channel}.`);
      let list;
      try { list = await fetchExploits(); }
      catch (e) { return fail(i, e.code === 429 ? 'WEAO is rate limiting me right now. Try again in a couple of minutes.' : 'Could not reach WEAO, so I cannot verify the setup. Nothing was saved.'); }
      if (!list.length) return fail(i, 'WEAO returned no exploits right now. Nothing was saved.');

      const roleId = role?.id ?? cfg.exploitsRole ?? null;
      let pingWarning = '';
      if (role && !role.mentionable) {
        const me = await i.guild.members.fetchMe();
        if (!channel.permissionsFor(me)?.has(PermissionFlagsBits.MentionEveryone)) {
          pingWarning = `\n${role} is not mentionable and I lack **Mention Everyone**, so the ping will not work. Make the role mentionable or give me that permission.`;
        }
      }
      try {
        const rendered = await exploitOverviewCard(list);
        await postTo(channel.id, rendered.card, rendered.buf, 'update.png');
      } catch (e) {
        console.error('Setup post failed:', e.message);
        return fail(i, `Could not post in ${channel} (${e.message}). Nothing was saved.`);
      }
      cfg.exploits = channel.id;
      if (roleId) cfg.exploitsRole = roleId;
      config.save();
      if (!state.data.exploits) seedExploits(list);
      return send(i, card({
        tag: 'Setup', title: 'Exploit updates are live',
        body: `Overview sent to ${channel}. Tracking ${list.length} executors.${roleId ? `\nUpdates will ping <@&${roleId}>.` : ''}${pingWarning}`,
        footer: 'Every executor update arrives with its changelog',
      }));
    },

    async changelog(i) {
      await i.deferReply();
      const wanted = i.options.getString('exploit').trim();
      const count = i.options.getInteger('count') ?? 1;
      try {
        let list = exploitCache;
        if (!list.length) list = await fetchExploits();
        const flatName = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
        const match = list.find(e => e.title.toLowerCase() === wanted.toLowerCase())
          ?? list.find(e => flatName(e.title) === flatName(wanted));
        const title = match?.title ?? wanted;
        const j = await fetchChangelogs(title);
        if (!j) return fail(i, `No changelog data found for **${title}**. Check the name and try again.`);
        const picked = pickEntries(j.changelogs, match?.version, count);
        const shown = j.displayName ?? title;
        const buttons = [{ label: 'WEAO', url: 'https://weao.xyz' }];
        if (match?.website) buttons.unshift({ label: 'Website', url: match.website });
        if (!picked.length) {
          return send(i, card({
            tag: 'Changelog', title: shown,
            body: 'No changelogs have been published for this executor yet.',
            fields: [['Entries', code(j.count ?? 0)], ...(match?.version ? [['Current version', code(match.version)]] : []), ...(j.trackerId ? [['Tracker ID', code(j.trackerId)]] : [])],
            buttons,
          }));
        }
        return send(i, card({
          tag: 'Changelog', title: `${shown} changelog`,
          body: match ? `${exploitStatus(match).label}${match.version ? `  ·  ${code(match.version)}` : ''}` : undefined,
          blocks: picked.map(en => `${en.version ? `**${en.version}**` : '**Update**'}${en.at ? `  ${ts(en.at)}` : ''}\n\`\`\`\n${clip(en.text.replace(/`/g, "'"), 900)}\n\`\`\``),
          buttons,
          footer: `${j.count ?? j.changelogs.length} entr${(j.count ?? j.changelogs.length) === 1 ? 'y' : 'ies'}${j.trackerId ? ` · tracker ${j.trackerId}` : ''}`,
        }));
      } catch (e) {
        return fail(i, e.code === 429 ? 'WEAO is rate limiting me, try again in a bit.' : 'Could not load that changelog right now.');
      }
    },
  };

  async function autocomplete(i) {
    const q = i.options.getFocused().toLowerCase();
    let list = exploitCache;
    if (!list.length) { try { list = await fetchExploits(); } catch { list = []; } }
    const out = list
      .filter(e => !q || e.title.toLowerCase().includes(q))
      .filter((e, n, arr) => arr.findIndex(x => x.title === e.title) === n)
      .slice(0, 25)
      .map(e => ({ name: e.title.slice(0, 100), value: e.title.slice(0, 100) }));
    // Let people type any name, even one that is not in the cache.
    if (q && !out.length) out.push({ name: i.options.getFocused().slice(0, 100), value: i.options.getFocused().slice(0, 100) });
    return i.respond(out.slice(0, 25));
  }

  // exposed for tests
  const internals = { normSet, normExploit, pickEntries, diffVersions, processExploits, processQueue, freshEntry, seedExploits, scanMeta, parseDate, downloadUrl, robloxCard, overviewCard, exploitCard, statusCard, exploitOverviewCard, state, config, checkVersions, checkExploits, fetchVersions };
  return { commands, autocomplete, start, internals };
};
