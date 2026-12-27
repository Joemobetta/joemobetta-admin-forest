/* Public client configuration for the team chat.
 * These values are safe for the browser: the anon key only grants what
 * Supabase Row Level Security allows. Never put a service_role / secret key here. */
window.TEAM_CONFIG = {
  SUPABASE_URL: 'https://snkmrmjqdkwkqkexhuvf.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNua21ybWpxZGt3a3FrZXhodXZmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcxODk4NzcsImV4cCI6MjExMjc2NTg3N30.lR54gQ4I_2SDfJDsnvucVqtd9SQ9ICzPEbxybUmnj40',
  BUCKET: 'team-chat',
  /* One storage upload (the bucket limit is 50 MB on the Free plan). */
  MAX_FILE_BYTES: 50 * 1024 * 1024,
  /* Bigger files are uploaded as parts of this size and joined on download. */
  CHUNK_BYTES: 40 * 1024 * 1024,
  /* Biggest file a guest or member can send (103 parts). */
  MAX_UPLOAD_BYTES: 4 * 1024 * 1024 * 1024,
  /* Fixed guest login for the "Continue as guest" button. */
  GUEST_EMAIL: 'guest@guest.com',
  GUEST_PASSWORD: 'password11',
  OWNER_EMAIL: 'joseph@joemobetta.com',
  POLL_MS: 4000,
  FEED_PAGE_SIZE: 100,
  SIGNED_URL_TTL: 43200,
  MAX_ATTACHMENTS_PER_MESSAGE: 60
};
