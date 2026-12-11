STATUS COMMAND UPDATE — DECEMBER 11, 2026

/status channel:#script-status loader:true has:true tiapt:soon onet:main tffa:false snfa:soon

channel and all six script values are required. Script mapping:
  loader  Loader
  has     Hide and Seek Extreme
  tiapt   Troll is a pinning tower 2
  onet    One Tap
  tffa    Throw Food For Animals
  snfa    Snipe For Animals

Every script accepts these string choices:
  true   Working
  false  Down / Not Working
  soon   Coming Soon
  main   Maintenance / Releasing Soon

snfa is the added sixth option for the Snipe For Animals script in your list.
The message posts to the selected text/announcement channel. Each invocation
posts a new board. This publishes the staff-supplied statuses; it does not probe
or execute scripts to infer their current availability.

The supplied original banner is included unchanged as assets/lunyx-status.png.
The surrounding card has no accent stripe or colored status emoji. The banner
retains its original purple details as supplied. The card shows all six script
names, individual statuses, a count summary and the update time.

Usage requires Manage Messages. The bot needs View Channel, Send Messages and
Attach Files in the destination channel. Success is confirmed privately with a
link to the published board; mentions are disabled.

To deploy: upload the extracted archive contents to the same GitHub branch,
keeping assets/ and tests/ as folders. Include status-board.js, publishing.js,
index.js, deploy.js, package.json and assets/lunyx-status.png. Keep your Render
environment settings. Redeploy once. Command registration runs on startup;
refresh Discord if it still displays the old /status interface.

Validation: 45 tests passed locally, including all four values for all six
scripts, command choices, channel permissions, the attached PNG, user access,
send errors, unchanged command definitions and all prior behavior tests.
No live server post or Render deployment was made from this chat.
The preview is a local layout approximation; Discord controls final rendering.

MYBOT — UI REWORK

The working bot in C:\Users\LENOVO\Documents\mybot has been updated.
All original command names remain available. /status has the new interface below;
other original command definitions are preserved.
Two publishing commands have been added, bringing the total to 39.

New publishing commands
/supported-list channel:#supported
Posts all 10 supplied executor links, including the Lucid and Lynx notes.
/update-log version:2.4.0 game:Example changelogs:New menu | Faster loading fixes:Fixed saving
Posts in the current channel. Fixes are optional. Separate entries with |, actual
new lines, or literal \n. Each section supports up to 25 entries. Both commands
require Manage Messages and return a private confirmation with a link to the post.

What changed
- Monochrome welcome, update, comparison and captcha graphics.
- Neutral buttons; no container accent colors or decorative emoji.
- Smaller headings, clearer details, fewer dividers and more natural copy.
- Selected help tabs are marked with a dot instead of a colored button.
- Bounded reply text and safe progress bars for unexpected API values.
- Earlier acknowledgements for slow commands and role assignment.
- Validated poll buttons and stronger IDs for new polls/sessions.
- Atomic JSON saves, previous-file backups and damaged-file recovery.
- Watcher errors remain visible even when a later job succeeds.
- Portable start.bat; restarts the named PM2 process, or runs Node if PM2 is absent.

Apply locally
Run start.bat in the existing mybot folder to start/restart this version.
Existing messages are not rewritten automatically. New replies, refreshed cards,
new welcome messages and watcher posts use the new UI. Run /welcomer with your
welcome channel to post a preview; run /verification with your existing settings
to replace its persistent panel.

Deploy elsewhere
Copy the entire source archive, including ui.js and storage.js. Keep your current
.env and JSON data files (giveaways, polls, warnings, configuration and watcher
state). The archive deliberately excludes credentials, live data and node_modules.
Run npm ci, then npm start. Node 24 was used for validation.
For Railway, retain DATA_DIR or RAILWAY_VOLUME_MOUNT_PATH on the existing volume.

Validation
npm run check
npm test
Tests run offline with isolated storage and mocked Discord/API interactions.
No bot login, command registration or server posts were made during validation.
The original command schemas are checked against the 37-command snapshot.
All 39 handlers are checked against registration, including the new commands.
45 tests pass, including local HTTP checks, publishing permissions, links and optional fixes.
The PNG tests inspect every pixel for grayscale, including avatar rendering.
The preview image is a local layout approximation; Discord renders the final UI.
Discord-provided mentions, user-supplied images, avatars in native thumbnails,
and server banners retain Discord's own appearance. Authored graphics and
interactive button styles are monochrome.

Recovery
Each successful JSON save keeps the previous valid file as <filename>.bak.
A corrupt file is recovered from that backup when possible. Without a valid
backup, startup stops rather than overwriting the data with an empty object.
Run a single bot instance per data directory.

Render + UptimeRobot
See RENDER-TUTORIAL.txt for the full setup. health.js enables /healthz and
/readyz when PORT or RENDER is set. render.yaml defines a free web service.
Render Free erases local JSON changes on restarts, deploys and spin-downs;
DATA_DIR does not make the filesystem persistent. External durable storage
is not configured. All hosting changes have been validated locally only.
