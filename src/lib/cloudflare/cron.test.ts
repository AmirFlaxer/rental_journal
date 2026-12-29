import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CRON_ROUTES, runCron } from "./cron";

const SECRET = "test-secret";

describe("runCron", () => {
  it.each([
    ["0 9 * * *", "/api/cron/notify"],
    ["0 8 16 * *", "/api/index-rates/refresh"],
  ])("קורא לנתיב הנכון עם הסוד: %s", async (cron, route) => {
    const fetchApp = vi.fn<(req: Request) => Promise<Response>>(async () => new Response("{}"));
    await runCron(cron, SECRET, fetchApp);

    expect(fetchApp).toHaveBeenCalledTimes(1);
    const req = fetchApp.mock.calls[0][0];
    expect(req.method).toBe("GET");
    expect(new URL(req.url).pathname).toBe(route);
    expect(req.headers.get("authorization")).toBe(`Bearer ${SECRET}`);
  });

  it("נכשל בקול כשהנתיב מחזיר שגיאה, כדי שהריצה תסומן ככושלת ב-Cloudflare", async () => {
    const fetchApp = async () => new Response("Unauthorized", { status: 401 });
    await expect(runCron("0 9 * * *", SECRET, fetchApp)).rejects.toThrow("/api/cron/notify: 401");
  });

  it("נכשל על תזמון לא מוכר בלי לקרוא לאפליקציה", async () => {
    const fetchApp = vi.fn(async () => new Response("{}"));
    await expect(runCron("* * * * *", SECRET, fetchApp)).rejects.toThrow("* * * * *");
    expect(fetchApp).not.toHaveBeenCalled();
  });

  it("נכשל כש-CRON_SECRET חסר בלי לקרוא לאפליקציה", async () => {
    const fetchApp = vi.fn(async () => new Response("{}"));
    await expect(runCron("0 9 * * *", undefined, fetchApp)).rejects.toThrow("CRON_SECRET");
    expect(fetchApp).not.toHaveBeenCalled();
  });
});

it("התזמונים ב-wrangler.jsonc זהים לאלה שהקוד מכיר", () => {
  const raw = readFileSync(path.resolve(__dirname, "../../../wrangler.jsonc"), "utf8");
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  expect([...config.triggers.crons].sort()).toEqual(Object.keys(CRON_ROUTES).sort());
});
