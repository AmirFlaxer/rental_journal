import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

// האפליקציה לא משתמשת ב-revalidate, ולכן די במטמון לקריאה בלבד: הדפים שנבנו מראש מוגשים
// מהקבצים הסטטיים. בלי ההגדרה הזו אין מטמון, והם נבנים מחדש בכל בקשה.
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
