const {
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize,
  MediaGalleryBuilder, MediaGalleryItemBuilder, SectionBuilder, ThumbnailBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
} = require('discord.js');

// One shared layout for replies, DMs and watcher posts. Discord's native neutral
// surface supplies the background; containers deliberately have no accent color.
function truncate(value, max) {
  const s = String(value);
  if (s.length <= max) return s;
  let out = s.slice(0, Math.max(0, max - 6)).trimEnd();
  if (/[\uD800-\uDBFF]$/.test(out)) out = out.slice(0, -1);
  if ((out.match(/```/g) ?? []).length % 2) out += '\n```';
  return `${out}…`;
}

function toButton(b) {
  const label = b.active ? `${b.label} ·` : b.label;
  const btn = new ButtonBuilder().setLabel(truncate(label, 80));
  if (b.url) return btn.setStyle(ButtonStyle.Link).setURL(b.url);
  // Meaning is carried by the label, including destructive actions.
  return btn.setStyle(ButtonStyle.Secondary).setCustomId(b.id).setDisabled(!!b.disabled);
}

function card({ tag, title, body, thumb, image, blocks, fields, buttons, rows, footer } = {}) {
  const c = new ContainerBuilder();
  let remaining = 3750; // Leave room for an optional role mention outside the card.
  const text = (value) => {
    const content = truncate(value, remaining);
    remaining -= content.length;
    return new TextDisplayBuilder().setContent(content || '\u200b');
  };
  const heading = [tag && `-# ${tag}`, title && `### ${title}`, body].filter(Boolean).join('\n');
  if (heading) {
    if (thumb) c.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(text(heading))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb)));
    else c.addTextDisplayComponents(text(heading));
  }
  if (image) c.addMediaGalleryComponents(new MediaGalleryBuilder()
    .addItems(new MediaGalleryItemBuilder().setURL(image)));

  const details = (fields ?? []).map(([k, v]) => `**${k}**  ${v ?? 'Not available'}`).join('\n');
  const sections = [...(blocks ?? []), details].filter(Boolean);
  if (sections.length && remaining > 10) {
    c.addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true));
    c.addTextDisplayComponents(text(sections.join('\n\n')));
  }
  const allRows = (rows ?? (buttons ? [buttons] : [])).filter(r => r?.length).slice(0, 5);
  for (const row of allRows) {
    c.addActionRowComponents(new ActionRowBuilder().addComponents(row.slice(0, 5).map(toButton)));
  }
  if (footer && remaining > 10) c.addTextDisplayComponents(text(`-# ${footer}`));
  if (!c.components.length) c.addTextDisplayComponents(text('Nothing to show yet.'));
  return c;
}

function bar(value, total, size = 10) {
  const ratio = Number(value) / Number(total);
  const filled = Number.isFinite(ratio) ? Math.round(Math.max(0, Math.min(1, ratio)) * size) : 0;
  return '▰'.repeat(filled) + '▱'.repeat(size - filled);
}

module.exports = { card, toButton, bar, truncate };
