import { NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

// Allow up to 5 minutes for large model cold-starts
export const maxDuration = 300;
import { auth } from "@/auth";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParseLib = require("pdf-parse");
async function pdfParse(buf: Buffer): Promise<{ text: string }> {
  const result = await pdfParseLib(buf);
  return { text: result.text };
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const mammoth = require("mammoth") as { extractRawText: (opts: { buffer: Buffer }) => Promise<{ value: string }> };

const MIME_PDF = "application/pdf";
const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MIME_DOC = "application/msword";
const MAX_SIZE = 10 * 1024 * 1024;

async function extractText(buffer: Buffer, mimeType: string): Promise<string> {
  if (mimeType === MIME_PDF) return (await pdfParse(buffer)).text;
  if (mimeType === MIME_DOCX || mimeType === MIME_DOC) return (await mammoth.extractRawText({ buffer })).value;
  throw new Error("סוג קובץ לא נתמך");
}

const SYSTEM = `אתה מנתח חוזי שכירות ונספחי הארכה בישראל.
חלץ את כל הנתונים הבאים מהמסמך והחזר JSON בלבד ללא שום טקסט נוסף, ללא markdown, ללא הסברים.
אם שדה לא קיים - הכנס null.
שים לב: המסמך יכול להיות חוזה שכירות מקורי (new_lease) או נספח הארכת שכירות/אופציה (extension_annex).`;

const buildPrompt = (text: string) => `חלץ מהמסמך הבא את הנתונים בדיוק בפורמט JSON זה:

{
  "documentType": "new_lease או extension_annex - אם המסמך הוא נספח הארכה/אופציה הכנס extension_annex",
  "property": {
    "address": "שם הרחוב בלבד (ללא מספר)",
    "houseNumber": "מספר הבית בלבד",
    "city": "עיר הנכס"
  },
  "tenant": {
    "firstName": "שם פרטי שוכר ראשי",
    "lastName": "שם משפחה שוכר ראשי",
    "idNumber": "ת.ז. שוכר ראשי (9 ספרות)",
    "phone": "טלפון שוכר ראשי",
    "email": "מייל שוכר ראשי"
  },
  "secondTenant": {
    "firstName": "שם פרטי שוכר שני / בן-בת זוג (null אם אין)",
    "lastName": "שם משפחה שוכר שני",
    "idNumber": "ת.ז. שוכר שני",
    "phone": "טלפון שוכר שני",
    "email": "מייל שוכר שני"
  },
  "lease": {
    "startDate": "תאריך תחילת השכירות המקורית בפורמט YYYY-MM-DD (אם נספח - תאריך תחילת החוזה המקורי)",
    "endDate": "תאריך סיום השכירות המקורית בפורמט YYYY-MM-DD (אם נספח - תאריך סיום החוזה המקורי לפני ההארכה)",
    "monthlyRent": 0,
    "depositAmount": 0,
    "terms": "תנאים מיוחדים חשובים עד 500 תווים"
  },
  "payment": {
    "method": "bank_transfer | checks | cash | bit | paybox",
    "checkBank": "שם בנק לשיקים",
    "checkBranch": "מספר סניף",
    "checkAccount": "מספר חשבון"
  },
  "option": {
    "hasOption": false,
    "optionMonths": null,
    "optionRent": null,
    "optionStartDate": null,
    "optionEndDate": null,
    "optionTerms": null
  },
  "extension": {
    "extensionStartDate": "אם נספח הארכה - תאריך תחילת תקופת ההארכה בפורמט YYYY-MM-DD, אחרת null",
    "extensionEndDate": "אם נספח הארכה - תאריך סיום תקופת ההארכה בפורמט YYYY-MM-DD, אחרת null",
    "extensionRent": null,
    "extensionTerms": null
  },
  "earlyTermination": {
    "hasEarlyTermProtection": false,
    "tenantNoticeDays": null,
    "landlordNoticeDays": null,
    "earlyTermTerms": null
  }
}

טקסט המסמך:
${text.slice(0, 20000)}`;

export async function POST(request: NextRequest) {
  const enc = new TextEncoder();

  // SSE helper
  const stream = new TransformStream();
  const writer = stream.writable.getWriter();

  const send = async (event: object) => {
    await writer.write(enc.encode(`data: ${JSON.stringify(event)}\n\n`));
  };

  // Keep-alive: send a comment every 20s so the browser doesn't close the connection
  let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  const startKeepAlive = () => {
    keepAliveTimer = setInterval(async () => {
      try { await writer.write(enc.encode(": keep-alive\n\n")); } catch { /* ignore if closed */ }
    }, 20000);
  };
  const stopKeepAlive = () => { if (keepAliveTimer) clearInterval(keepAliveTimer); };

  const run = async () => {
    startKeepAlive();
    try {
      const session = await auth();
      if (!session?.user?.id) {
        await send({ type: "error", text: "Unauthorized" });
        return;
      }

      const { data: { user: dbUser } } = await supabaseAdmin.auth.admin.getUserById(session.user.id);
      const provider = (dbUser?.user_metadata?.llm_provider as string | undefined) || process.env.LLM_PROVIDER || "gemini";
      if (provider === "anthropic" && !process.env.ANTHROPIC_API_KEY) {
        await send({ type: "error", text: "מפתח ANTHROPIC_API_KEY חסר ב-.env" });
        return;
      }
      if (provider === "gemini" && !process.env.GEMINI_API_KEY) {
        await send({ type: "error", text: "מפתח GEMINI_API_KEY חסר ב-.env" });
        return;
      }

      // Step 1 - read file
      await send({ type: "status", step: 1, text: "קורא את הקובץ..." });
      const formData = await request.formData();
      const file = formData.get("file") as File | null;
      if (!file) { await send({ type: "error", text: "לא נבחר קובץ" }); return; }

      const mimeType = file.type || "application/octet-stream";
      if (![MIME_PDF, MIME_DOCX, MIME_DOC].includes(mimeType)) {
        await send({ type: "error", text: "יש להעלות PDF או DOCX בלבד" }); return;
      }
      if (file.size > MAX_SIZE) {
        await send({ type: "error", text: "הקובץ גדול מדי (מקסימום 10MB)" }); return;
      }

      // Step 2 - extract text
      await send({ type: "status", step: 2, text: `מחלץ טקסט מ-${mimeType === MIME_PDF ? "PDF" : "DOCX"}...` });
      const buffer = Buffer.from(await file.arrayBuffer());
      const text = await extractText(buffer, mimeType).catch(() => "");

      const isDoc = mimeType === MIME_DOC;
      const isScanned = !text.trim() && mimeType === MIME_PDF;
      const needsGeminiVision = isScanned && !text.trim();

      if (isDoc && !text.trim()) {
        await send({ type: "error", text: "קובץ DOC ישן אינו נתמך - פתח ב-Word ושמור כ-DOCX או PDF ונסה שוב" }); return;
      }
      if (!text.trim() && !needsGeminiVision) {
        await send({ type: "error", text: "לא ניתן לחלץ טקסט מהקובץ" }); return;
      }
      if (needsGeminiVision && provider !== "gemini") {
        await send({ type: "error", text: "PDF סרוק מזוהה - יש לבחור Gemini בהגדרות" }); return;
      }

      if (needsGeminiVision) {
        await send({ type: "status", step: 2, text: "PDF סרוק - שולח ישירות ל-Gemini לזיהוי תמונה..." });
      } else {
        await send({ type: "status", step: 2, text: `חולץ טקסט (${text.length.toLocaleString()} תווים)` });
      }

      // Step 3 - LLM
      const modelLabel = provider === "ollama"
        ? `Ollama / ${process.env.OLLAMA_MODEL || "muse-glimmer-1.5:30b"}`
        : provider === "gemini"
        ? `Gemini / ${process.env.GEMINI_MODEL || "gemini-2.5-flash"}`
        : "Claude";
      await send({ type: "status", step: 3, text: `שולח ל-${modelLabel}...` });

      const prompt = buildPrompt(text);
      let rawResponse = "";

      if (provider === "ollama") {
        const baseUrl = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
        const model = process.env.OLLAMA_MODEL || "muse-glimmer-1.5:30b";

        // Use Ollama native /api/chat - supports think:false directly
        const res = await fetch(`${baseUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: SYSTEM },
              { role: "user", content: prompt },
            ],
            options: { temperature: 0 },
            think: false, // skip the long thinking phase for fast direct output
            stream: true,
          }),
        });

        if (!res.ok) {
          const err = await res.text();
          await send({ type: "error", text: `Ollama שגיאה (${res.status}): ${err.slice(0, 200)}` });
          return;
        }

        // Stream tokens from Ollama native API (newline-delimited JSON)
        const reader = res.body!.getReader();
        const dec = new TextDecoder();
        let buffer2 = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer2 += dec.decode(value, { stream: true });
          const lines = buffer2.split("\n");
          buffer2 = lines.pop() ?? "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const chunk = JSON.parse(trimmed);
              // thinking tokens (Qwen3)
              if (chunk.message?.thinking) {
                await send({ type: "thinking", text: chunk.message.thinking });
              }
              // actual response tokens
              const token = chunk.message?.content;
              if (token) {
                rawResponse += token;
                await send({ type: "token", text: token });
              }
            } catch { /* skip malformed */ }
          }
        }
      } else if (provider === "gemini") {
        const modelName = process.env.GEMINI_MODEL || "gemini-2.5-flash";
        const apiKey = process.env.GEMINI_API_KEY!;

        const parts = needsGeminiVision
          ? [
              { inline_data: { mime_type: "application/pdf", data: buffer.toString("base64") } },
              { text: `${SYSTEM}\n\n${buildPrompt("[ראה את הקובץ המצורף - קרא את הטקסט ממנו ישירות]")}` },
            ]
          : [{ text: `${SYSTEM}\n\n${prompt}` }];

        const body = JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0 } });

        // Models to try in order - if the primary model is overloaded, fall back
        const modelChain = [modelName];
        if (modelName === "gemini-2.5-flash") modelChain.push("gemini-2.5-pro", "gemini-1.5-flash");
        else if (!modelChain.includes("gemini-1.5-flash")) modelChain.push("gemini-1.5-flash");

        const MAX_ATTEMPTS_PER_MODEL = 3;
        type GeminiResp = { error?: { message: string; code?: number; status?: string }; candidates?: { content?: { parts?: { text?: string }[] } }[] };
        let geminiJson: GeminiResp | null = null;
        let lastErr: unknown = null;
        let lastApiError: string | null = null;

        outerModels: for (const activeModel of modelChain) {
          for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_MODEL; attempt++) {
            const ctl = new AbortController();
            const timeout = setTimeout(() => ctl.abort(), 120_000);
            try {
              if (attempt > 1 || activeModel !== modelName) {
                await send({ type: "status", step: 3, text: `ניסיון ${attempt}/${MAX_ATTEMPTS_PER_MODEL} מול ${activeModel}...` });
              }
              const geminiRes = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/${activeModel}:generateContent?key=${apiKey}`,
                { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: ctl.signal }
              );
              clearTimeout(timeout);
              const json = (await geminiRes.json()) as GeminiResp;

              // API-level error (503 overloaded, 429 rate limit, etc.)
              if (json.error) {
                lastApiError = json.error.message;
                const status = json.error.status || "";
                const code = json.error.code || 0;
                const retryable = status === "UNAVAILABLE" || status === "RESOURCE_EXHAUSTED" || code === 503 || code === 429 || /overload|high demand|unavailable|rate/i.test(json.error.message);
                if (retryable) {
                  if (attempt < MAX_ATTEMPTS_PER_MODEL) {
                    await new Promise((r) => setTimeout(r, 2000 * attempt));
                    continue;
                  }
                  // Exhausted attempts for this model - try next model in chain
                  continue outerModels;
                }
                // Non-retryable API error - bail out immediately
                throw new Error(`Gemini: ${json.error.message}`);
              }

              geminiJson = json;
              lastErr = null;
              break outerModels;
            } catch (e) {
              clearTimeout(timeout);
              // If it's the non-retryable API error we just threw, propagate
              if (e instanceof Error && e.message.startsWith("Gemini: ")) throw e;
              lastErr = e;
              if (attempt < MAX_ATTEMPTS_PER_MODEL) {
                await new Promise((r) => setTimeout(r, 1500 * attempt));
              }
            }
          }
        }

        if (!geminiJson) {
          if (lastApiError) {
            throw new Error(`Gemini עמוס כרגע בכל המודלים שנבדקו (${modelChain.join(", ")}). הודעה אחרונה: ${lastApiError}. נסה שוב בעוד כמה דקות, או החלף ספק ב-Ollama/Anthropic בהגדרות.`);
          }
          const e = lastErr as (Error & { cause?: { code?: string; message?: string } }) | null;
          const detail = e?.cause?.code || e?.cause?.message || e?.message || "unknown";
          throw new Error(`כשל בחיבור ל-Gemini: ${detail}. בדוק חיבור לאינטרנט / חומת אש / פרוקסי.`);
        }
        const token = geminiJson.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        if (!token) throw new Error("Gemini החזיר תגובה ריקה - ייתכן שהמסמך נחסם ע״י מסנני התוכן");
        rawResponse = token;
        await send({ type: "token", text: token });
      } else {
        // Anthropic streaming
        const Anthropic = (await import("@anthropic-ai/sdk")).default;
        const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
        const streamResp = client.messages.stream({
          model: "claude-opus-4-6",
          max_tokens: 2048,
          system: SYSTEM,
          messages: [{ role: "user", content: prompt }],
        });

        for await (const event of streamResp) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            rawResponse += event.delta.text;
            await send({ type: "token", text: event.delta.text });
          }
        }
      }

      // Step 4 - parse
      await send({ type: "status", step: 4, text: "מעבד תוצאות..." });
      const match = rawResponse.trim().match(/\{[\s\S]*\}/);
      if (!match) {
        await send({ type: "error", text: "לא ניתן לפרסר JSON מתגובת ה-LLM" }); return;
      }
      const result = JSON.parse(match[0]);
      await send({ type: "result", data: result });
    } catch (err) {
      await send({ type: "error", text: err instanceof Error ? err.message : "שגיאה בחילוץ" });
    } finally {
      stopKeepAlive();
      await writer.close();
    }
  };

  run(); // fire and forget - stream handles lifecycle

  return new Response(stream.readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
