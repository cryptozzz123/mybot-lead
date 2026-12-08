MYBOT — UI REWORK

The working bot in C:\Users\LENOVO\Documents\mybot has been updated.
All 37 original slash commands, options, choices and default permissions are preserved.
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
24 tests pass, including local HTTP checks, publishing permissions, links and optional fixes.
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
