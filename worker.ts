// נקודת-הכניסה ב-Cloudflare: האפליקציה שבנה OpenNext, בתוספת המשימות המתוזמנות.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - הקובץ נוצר רק ב-npm run cf:build, ולכן לא קיים בבדיקת הטיפוסים
import { default as app } from "./.open-next/worker.js";
import { runCron } from "./src/lib/cloudflare/cron";

const worker = {
  fetch: app.fetch,
  async scheduled(event: { cron: string }, env: { CRON_SECRET?: string }, ctx: unknown) {
    await runCron(event.cron, env.CRON_SECRET, (request) => app.fetch(request, env, ctx));
  },
};

export default worker;
