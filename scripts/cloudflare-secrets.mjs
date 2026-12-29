// כותב את סודות ה-Worker ממשתני הסביבה לקובץ JSON עבור wrangler --secrets-file.
// עוצר את הפריסה אם חסר סוד חובה, כדי שלא יעלה אתר שבור. מדפיס שמות בלבד, לעולם לא ערכים.
import { writeFileSync } from "node:fs";

const REQUIRED = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "GEMINI_API_KEY",
  "CRON_SECRET",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "VAPID_SUBJECT",
];
const OPTIONAL = ["GEMINI_MODEL"];

const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`חסרים סודות ב-GitHub: ${missing.join(", ")}`);
  process.exit(1);
}

const names = [...REQUIRED, ...OPTIONAL].filter((name) => process.env[name]);
const target = process.argv[2];
writeFileSync(target, JSON.stringify(Object.fromEntries(names.map((n) => [n, process.env[n]]))), { mode: 0o600 });
console.log(`נכתבו ${names.length} סודות: ${names.join(", ")}`);
