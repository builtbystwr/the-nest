// The two settings a household changes. See docs/SETUP.md.
//
// Leave SUPABASE_URL empty and the app runs as a demo: sample data built
// in, saved only in this browser, with a reset. Fill in your own
// project's URL and publishable key and it becomes a real shared app.
// Both values are browser-safe by design: the publishable key only
// identifies the project, and every permission lives in Postgres grants
// and Row Level Security (db/setup.sql).
export const SUPABASE_URL = "";
export const SUPABASE_KEY = "";

// The two people who share the ledger, exactly as each one's Supabase
// display_name is set. db/setup.sql checks the same two names.
export const PEOPLE = ["Alex", "Sam"];

export const DEMO = !SUPABASE_URL;
