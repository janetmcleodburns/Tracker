// Project settings in one place. The anon key is public by design (it ships in every page).
// What protects the data is Row-Level Security plus the sign-in below, not this key.
export const SUPA_URL = 'https://egqyhhqtcpssdwolbtvd.supabase.co';
export const SUPA_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVncXloaHF0Y3Bzc2R3b2xidHZkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODEwMjE4NjAsImV4cCI6MjA5NjU5Nzg2MH0.AYzOBpIj4RdbLxrKf_IEQOEurbxDVWtKra_jVZrHKPg';

// Pre-filled on the sign-in screen. Not used anywhere else in the logic. Who may read or write
// is decided on the server by the policies in Tracker-security/enable_rls.sql.
export const OWNER_EMAIL = 'janetburns@mcleodconsulting.com';

// Where the emailed sign-in link sends her back to. Must be listed under
// Supabase > Authentication > URL Configuration > Redirect URLs.
export const AUTH_REDIRECT_URL = 'https://janetmcleodburns.github.io/Tracker/';
