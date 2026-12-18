# Joegetta MoBetta — Forest Admin & Team Chat

A standalone static site for Joseph Goree / Joegetta MoBetta LLC (Gladstone, MO).

- **Landing page:** a full-screen forest scene with parallax, drifting mist, light rays and falling leaves. The big **Admin** button in the middle opens the team sign in.
- **Private team chat:** plain HTML/CSS/JS in the browser. Supabase Auth handles logins, Supabase Postgres (with Row Level Security) handles messages and members, and a private Supabase Storage bucket handles file uploads.
- **No build step.** Upload the folder to Cloudflare Pages as-is. There is no server and no secret key in the browser.

The site lives side by side with the older admin chat in the same Supabase project:

| Older chat (not touched) | This site |
| --- | --- |
| `public.jm_accounts`, `public.jm_messages`, `public.jm_attachments` | `public.team_members`, `public.team_messages`, `public.team_attachments` |
| bucket `jm-admin-chat` | bucket `team-chat` (private, 25 MB per file) |
| `jm_*` functions | `team_*` functions |

## Files

```
index.html                      landing page, login, chat, paste-block modal, admin console
css/styles.css                  forest theme, chat layout, mobile rules
js/config.js                    public Supabase URL + anon key + limits
js/forest.js                    forest photo loader, parallax and drifting-leaf canvas
js/app.js                       auth, feed, uploads, paste block, admin console
assets/forest.webp.part00..08   forest photo (1200px WebP, 60 KB), stored as base64 text parts
_headers                        Cloudflare Pages headers (noindex, CSP, security)
robots.txt                      Disallow all
supabase/migrations/0001_team_chat.sql   tables, RPCs, RLS policies, bucket
```

The forest backdrop is a real forest photo (sun rays through tall trunks, ferns and moss), resized to 1200px wide and saved as a WebP image of 60,432 bytes (about 60 KB) at quality 48. The repo stores it as nine base64 text parts (`assets/forest.webp.part00` to `part08`, 80,576 characters in total). `js/forest.js` fetches the parts, joins them, decodes the image and uses it as the backdrop for the landing page and the chat view. The mist bands, light rays and falling-leaf canvas are separate layers that sit on top of the photo. If the photo cannot load, the dark green gradient stays visible.

## Supabase

Project: **Joemobetta's Project** (`snkmrmjqdkwkqkexhuvf`), region us-east-1.

The migration in `supabase/migrations/0001_team_chat.sql` is **already applied** to that project. To apply it to a fresh project, open **SQL Editor → New query**, paste the whole file, and run it. It is safe to run again (idempotent).

What it creates:

- `team_members` (id = auth user id, email, display_name, role `owner|admin|agent`, is_active, created_at)
- `team_messages` (author snapshot name/role, body, created_at)
- `team_attachments` (file name, mime type, size, storage path)
- private bucket `team-chat` with a 25 MB file size limit
- RPCs: `team_me`, `team_list_members`, `team_create_member`, `team_set_member_role`, `team_set_member_active`, `team_remove_member`, `team_post_message`
- RLS policies so only active members can read or write team data and only admins can manage members. Account creation runs inside a `SECURITY DEFINER` SQL function, so **no service key is needed or allowed in the browser.**

The owner row for `joseph@joemobetta.com` (role `owner`) is seeded by the migration. The owner can never be disabled, demoted or removed.

## Configuration

`js/config.js` holds the public client settings:

```js
SUPABASE_URL: 'https://snkmrmjqdkwkqkexhuvf.supabase.co'
SUPABASE_ANON_KEY: 'eyJ...'   // public "anon" key from Project Settings -> API
BUCKET: 'team-chat'
MAX_FILE_BYTES: 25 * 1024 * 1024
POLL_MS: 4000
```

The anon key is safe to ship in a browser: RLS limits what it can do. **Never** put the `service_role` / `sb_secret_...` key in this repo or in `config.js`.

Optional hardening in the Supabase dashboard: **Authentication → Sign In / Providers → Email** → turn off *Allow new users to sign up*. The app has no sign-up form and accounts can only be created by an admin from inside the chat, so this is a second lock on the same door.

## First admin / first login

The Supabase Auth user `joseph@joemobetta.com` already exists in this project (it was created before this site). The migration links it to the owner row.

1. Open the site and click **Admin**.
2. Sign in as `joseph@joemobetta.com` with the password used for the older admin chat.
3. If that password is lost: Supabase dashboard → **Authentication → Users** → find `joseph@joemobetta.com` → **Reset password** (or use *Send password recovery* if email is set up), then sign in again.

There is no public sign-up. Anyone who signs in without a row in `team_members`, or with `is_active = false`, sees *"This account is not allowed in the team chat"* (or *"…has been turned off"*) and is signed out at once.

## Using the chat

- **Messages:** chronological feed, newest at the bottom, auto-scroll, 4-second refresh, plus refresh on tab focus.
- **Code blocks:** write fenced code with three backticks (` ```js … ``` `). Each block gets a **Copy** button.
- **Attach files:** paperclip button (multi-select), drag and drop onto the chat, or paste a file from the clipboard. Up to 20 files per message, 25 MB per file. Images show a preview and open in a new tab; every other file shows type, size and a **Download** button. Files over 25 MB are rejected with a clear message.
- **Paste block:** paste many lines or pick `.txt/.md/.json/.js/...` files. Options: format as a code block, choose a language, split pasted text at lines that are only `---`. Long blocks are split into 12,000-character messages. Pick several files and each file becomes its own message.
- **Team console (owner + admins):** list members, create agent/admin accounts (name, email, 8–72 character password, with a password generator), change role, disable/enable, remove. Agents cannot open the console, and the database rejects admin calls from agent sessions.

## Deploy on Cloudflare Pages

Static site, no build command, no output directory rewrite needed (publish the repo root).

Option A — connect the Git repo (recommended):

1. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git**.
2. Pick `Joemobetta/joemobetta-admin-forest`, branch `main`.
3. Framework preset: **None**. Build command: leave empty. Build output directory: `/`.
4. **Save and Deploy**. `_headers` is applied automatically (noindex, nofollow on every path).
5. Optional: add a custom domain under **Custom domains**.

Option B — direct upload with Wrangler:

```bash
npm install -g wrangler
wrangler pages project create joemobetta-admin-forest --production-branch main
wrangler pages deploy . --project-name joemobetta-admin-forest
```

## Security notes

- Every response carries `X-Robots-Tag: noindex, nofollow, noarchive` (via `_headers`), `robots.txt` disallows all, and every HTML page has `<meta name="robots" content="noindex, nofollow">`.
- `anon` has no privileges on `team_*` tables or functions; only `authenticated` sessions can call them, and RLS plus `team_is_member()` checks decide what each session sees.
- Storage objects live under `<auth-user-id>/<random>.<ext>` in the private `team-chat` bucket. Members read all team files through short-lived signed URLs; uploads are only allowed into the caller's own folder.
- No service key exists anywhere in this repo or in the browser code.
- Removed members lose access immediately (no row in `team_members`). Their login row stays in `auth.users` so old messages keep their author history.
