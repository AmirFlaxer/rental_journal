// משימות מתוזמנות ב-Cloudflare. בניגוד ל-Vercel, שקורא לנתיב HTTP, Cloudflare מפעיל את
// scheduled() שב-worker.ts, ולכן כאן ממופה כל תזמון לנתיב ה-API שלו.
// התזמונים חייבים להיות זהים ל-triggers.crons ב-wrangler.jsonc (נאכף בבדיקה). השעות ב-UTC.
export const CRON_ROUTES: Record<string, string> = {
  "0 8 * * *": "/api/cron/notify",
  "0 8 16 * *": "/api/index-rates/refresh",
};

export async function runCron(
  cron: string,
  secret: string | undefined,
  fetchApp: (request: Request) => Promise<Response>
): Promise<void> {
  const route = CRON_ROUTES[cron];
  if (!route) throw new Error(`תזמון לא מוכר: ${cron}`);
  if (!secret) throw new Error("CRON_SECRET לא מוגדר");

  // הבקשה לא יוצאת לרשת: fetchApp מעביר אותה ישירות לאפליקציה, והדומיין הוא רק מציין-מקום.
  const response = await fetchApp(
    new Request(`https://cron.internal${route}`, {
      headers: { Authorization: `Bearer ${secret}` },
    })
  );
  if (!response.ok) throw new Error(`${route}: ${response.status}`);
}
