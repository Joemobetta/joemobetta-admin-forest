# Joegetta MoBetta — Forest Admin & Team Chat

A standalone static site for Joseph Goree / Joegetta MoBetta LLC (Gladstone, MO).

- **Landing page:** a full-screen forest scene with parallax, drifting mist, light rays and falling leaves. The big **Admin** button in the middle opens the team sign in.
- **Private team chat:** plain HTML/CSS/JS in the browser. Supabase Auth handles logins, Supabase Postgres (with Row Level Security) handles messages and members, and a private Supabase Storage bucket handles file uploads.
- **Chat roots:** a tree symbol at the top of the chat opens a web diagram where each bubble is a chat feed. Roots are chat feeds; subroots branch off a root. The **Team Leader**, Admin and Owner roles can add roots and subroots.
- **Workspace:** the three-line menu at the top left opens the menu. **Workspace** holds the customer database, estimates and invoices with a live preview, an expense tracker with receipt scanning, and a mileage tracker. Estimates, invoices, expense logs and mileage logs download as PDF files.
- **No build step.** Upload the folder to Cloudflare Pages as-is. There is no server and no secret key in the browser.

The site lives side by side with the older admin chat in the same Supabase project:

| Older chat (not touched) | This site |
| --- | --- |
| `public.jm_accounts`, `public.jm_messages`, `public.jm_attachments` | `public.team_members`, `public.team_messages`, `public.team_attachments` |
| bucket `jm-admin-chat` | bucket `team-chat` (private, 50 MB per upload; bigger files are split into parts) |
| `jm_*` functions | `team_*` functions |

## Files

```
index.html                      landing page, login, chat, paste-block modal, admin console, menu, tree panel, workspace container
css/styles.css                  forest theme, chat layout, mobile rules
css/extras.css                  menu, chat tree, workspace, document preview and print-like paper styles
js/config.js                    public Supabase URL + anon key + limits
js/forest.js                    forest photo backdrop, parallax and drifting-leaf canvas
js/pdf.js                       small PDF writer (text, lines, tables) with no library
js/app.js                       auth, feeds, chat tree, menu, uploads, paste block, admin console
js/workspace.js                 customers, estimates and invoices, expenses with receipt scan, mileage
assets/forest.webp               forest photo (1200px WebP, 60 KB)
_headers                        Cloudflare Pages headers (noindex, CSP, security)
robots.txt                      Disallow all
supabase/migrations/0001_team_chat.sql   tables, RPCs, RLS policies, bucket
supabase/migrations/0002_workspace.sql   Team Leader role, chat tree, workspace tables and policies
supabase/migrations/0003_profiles.sql   profile photos (looping GIF avatars)
supabase/migrations/0004_attachment_limit.sql   60 attachments per message
supabase/migrations/0005_guest_feed.sql  guest login, isolated Guest Feed, chunked files, 50 MB bucket limit
```

The forest backdrop is a real forest photo (sun rays through tall trunks, ferns and moss), resized to 1200px wide and saved as a WebP image of 60,432 bytes (about 60 KB) at quality 48. It is stored as a normal image file, `assets/forest.webp`. `js/forest.js` points the landing page and the chat view at that file. The mist bands, light rays and falling-leaf canvas are separate layers that sit on top of the photo. If the photo cannot load, the dark green gradient stays visible.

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

The second migration, `supabase/migrations/0002_workspace.sql`, is **also already applied** to this project. It adds:

- role `team_leader` (`team_members.role` now allows `owner`, `admin`, `team_leader`, `agent`), helper `team_is_leader()`
- `team_threads` (chat feeds: `title`, optional `parent_id` for subroots) and `team_messages.thread_id`; existing messages were moved into the root feed **Team chat**
- RPCs `team_create_thread(p_title, p_parent_id)` (Team Leader, Admin, Owner only) and `team_post_message(p_thread_id, p_body, p_attachments)`
- workspace tables `team_customers`, `team_documents`, `team_expenses`, `team_mileage`, readable and writable by every active team member
- RLS policies and grants for all new tables; `anon` has no access

To apply it to a fresh project, run the file in **SQL Editor → New query**. It is safe to run again.

## Roles

| Role | Chat + files | Chat tree (add roots and subroots) | Workspace tools | Team console (manage members) |
| --- | --- | --- | --- | --- |
| Owner | yes | yes | yes | yes (protected account) |
| Admin | yes | yes | yes | yes |
| Team Leader | yes | yes | yes | no |
| Agent | yes | no (can open any feed) | yes | no |
| Guest | Guest Feed only | no | no | no |

To make someone a Team Leader, open **Team** (owner/admin), pick the role in the member row, or choose *Team Leader* when creating an account. Changing a role takes effect the next time the member's access is checked (within a few seconds) and the database rejects tree changes from non-privileged sessions.

## Configuration

`js/config.js` holds the public client settings:

```js
SUPABASE_URL: 'https://snkmrmjqdkwkqkexhuvf.supabase.co'
SUPABASE_ANON_KEY: 'eyJ...'   // public "anon" key from Project Settings -> API
BUCKET: 'team-chat'
MAX_FILE_BYTES: 50 * 1024 * 1024        // one storage upload (bucket limit)
CHUNK_BYTES: 40 * 1024 * 1024           // part size for bigger files
MAX_UPLOAD_BYTES: 4 * 1024 * 1024 * 1024
GUEST_EMAIL: 'guest@guest.com'
GUEST_PASSWORD: 'password11'
POLL_MS: 4000
```

The anon key is safe to ship in a browser: RLS limits what it can do. **Never** put the `service_role` / `sb_secret_...` key in this repo or in `config.js`.

The `Content-Security-Policy` in `_headers` allows `https://cdn.jsdelivr.net` for the receipt OCR script and worker, and `https://tessdata.projectnaptha.com` for the OCR language data. If you deploy with a policy that blocks those hosts, the rest of the site still works; receipt scanning shows a clear message and you can enter expense details by hand.

Optional hardening in the Supabase dashboard: **Authentication → Sign In / Providers → Email** → turn off *Allow new users to sign up*. The app has no sign-up form and accounts can only be created by an admin from inside the chat, so this is a second lock on the same door.

## First admin / first login

The Supabase Auth user `joseph@joemobetta.com` already exists in this project (it was created before this site). The migration links it to the owner row.

1. Open the site and click **Admin**.
2. Sign in as `joseph@joemobetta.com` with the password used for the older admin chat.
3. If that password is lost: Supabase dashboard → **Authentication → Users** → find `joseph@joemobetta.com` → **Reset password** (or use *Send password recovery* if email is set up), then sign in again.

There is no public sign-up. Anyone who signs in without a row in `team_members`, or with `is_active = false`, sees *"This account is not allowed in the team chat"* (or *"…has been turned off"*) and is signed out at once.

## Using the chat

- **Menu:** the three-line symbol at the top left opens the menu. Choose **Workspace** to open the workspace window, or **Chat roots** to open the tree.
- **Chat roots (tree):** each bubble is a chat feed. Click a bubble to open that feed; the bar under the header shows the feed name and, for a subroot, its parent root feed. **Team Leaders, Admins and Owners** see a builder bar: type a name, choose *New root chat feed* or *Subroot of: <root>*, and press **Add to tree**. They can also click a root bubble's *＋ subroot* button to pre-select that parent. A new feed opens as soon as it is added. Every feed has its own messages, attachments and history.
- **Messages:** chronological feed per chat feed, newest at the bottom, auto-scroll, 4-second refresh, plus refresh on tab focus.
- **Code blocks:** write fenced code with three backticks (` ```js … ``` `). Each block gets a **Copy** button.
- **Attach files:** paperclip button (multi-select), folder picker, drag and drop onto the chat, or paste a file from the clipboard. Up to 60 files per message. One storage upload can be up to **50 MB (52,428,800 bytes)**, the Supabase Free plan maximum. Bigger files (up to 4 GB) are split into 40 MB parts and joined again in the browser when downloaded. Images show a preview and open in a new tab; every other file shows type, size and a **Download** button.
- **Paste block:** paste many lines or pick `.txt/.md/.json/.js/...` files. Options: format as a code block, choose a language, split pasted text at lines that are only `---`. Long blocks are split into 12,000-character messages. Pick several files and each file becomes its own message.
- **Team console (owner + admins):** list members, create agent/team leader/admin accounts (name, email, 8–72 character password, with a password generator), change role, disable/enable, remove. Agents and Team Leaders cannot open the console, and the database rejects admin calls from their sessions.

## Guest feed

The sign-in card has a **Continue as guest** button. It signs in with one fixed guest login (`guest@guest.com`, created once by `0005_guest_feed.sql`) and opens the root feed **Guest Feed**.

- Guests can send text and upload files, including files bigger than one upload (split into parts and joined on download). Uploads work from a phone; the limit is the same 4 GB per file.
- Guests are isolated on the server: role `guest` in `team_members`, a `team_threads.is_guest` flag, and RLS/RPC checks (`team_is_member()` excludes guests, plus `team_can_read_thread()`, `team_can_read_message()` and `team_can_read_object()`). Direct API calls as the guest return only Guest Feed rows. Other threads, messages, attachments, members, workspace tables and files outside the Guest Feed are refused.
- The guest's name on messages is **Guest**. Guests cannot see the menu, workspace, chat tree, team console or other members.
- Owners and admins see **Guest Feed** in the chat roots tree (marked *Guest feed*) and in the thread list, can read every guest message and file, and can reply with text or files. Team Leaders and Agents do not see the Guest Feed.
- The guest account is protected: it cannot be removed, disabled or given another role from the team console.
- Exact upload limits: 52,428,800 bytes (50 MiB) is the largest single upload the Supabase Free plan accepts; 52,428,801 bytes fails. Files above 52,428,800 bytes are sent in 40 MiB parts (up to 4 GiB per file) and reassembled in the browser on download.

## Using the workspace

Open the menu and choose **Workspace**. The window has four tabs:

- **Customers:** customer database with name, company, email, phone, address, city, state, ZIP and notes. Team Leaders, Admins, Owners and Agents can add, edit and delete customers; the list shows all saved contacts.
- **Estimates & Invoices:** create an estimate or invoice and edit it next to a live white-paper preview. Fields: type, status, number, currency, issue and due dates, your business details (with an uploaded logo), Bill To (pick a saved customer to fill it in), unlimited line items with description, quantity and rate, discount %, tax label and rate %, shipping, amount paid, notes, terms and payment details. Totals (subtotal, discount, tax, total, balance due) update as you type. Saved estimate rows have **Convert to invoice**. **Download PDF** builds a PDF of the document.
- **Expenses:** upload a receipt image (or PDF). Images are scanned in the browser with **Tesseract.js** (loaded from jsDelivr; text data from tessdata.projectnaptha.com) to find the vendor, date, total and tax, then the expense is posted automatically to the log with the receipt attached. The scan text is shown under each scanned item and the fields stay editable. If a scan fails, the message explains it and you can type the details and press **Save expense**. You can also add expenses by hand, edit or delete them, view the receipt, and **Download expense log (PDF)**. Receipts are stored in the private `team-chat` bucket.
- **Mileage:** log business trips with date, vehicle, start and end locations, purpose, start and end odometer, total miles, rate per mile and notes. Miles fill in from the odometer readings when both are entered, and the deduction is calculated as miles × rate. Add, edit or delete trips, see total miles and total deduction, and **Download mileage log (PDF)**.

PDF files are generated in the browser by `js/pdf.js` with no external library and no server. Amounts use the currency picked on the document. All workspace tables are shared by the active team through RLS; only active members can read or change them.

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
