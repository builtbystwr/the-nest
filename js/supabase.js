import { SUPABASE_URL, SUPABASE_KEY, DEMO } from "./config.js";
import { createDemoClient } from "./demo/client.js";

// The client is vendored (js/vendor/, loaded by index.html) rather than
// imported from a CDN: a CDN served it as 16 chained cross-origin
// requests, most of a slow cold open. One same-origin file instead,
// precached by the service worker. Upgrade = drop in a new pinned file,
// update index.html + sw.js.
//
// With no project configured, a stand-in client answers the same calls
// from sample data kept in this browser (js/demo/).
export const supabase = DEMO
  ? createDemoClient()
  : window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
