/* Public client configuration for the team chat.
 * These values are safe for the browser: the anon key only grants what
 * Supabase Row Level Security allows. Never put a service_role / secret key here. */
window.TEAM_CONFIG = {
  SUPABASE_URL: 'https://snkmrmjqdkwkqkexhuvf.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNua21ybWpxZGt3a3FrZXhodXZmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcxODk4NzcsImV4cCI6MjExMjc2NTg3N30.lR54gQ4I_2SDfJDsnvucVqtd9SQ9ICzPEbxybUmnj40',
  BUCKET: 'team-chat',
  MAX_FILE_BYTES: 25 * 1024 * 1024,
  OWNER_EMAIL: 'joseph@joemobetta.com',
  POLL_MS: 4000,
  FEED_PAGE_SIZE: 100,
  SIGNED_URL_TTL: 43200,
  MAX_ATTACHMENTS_PER_MESSAGE: 20
};
