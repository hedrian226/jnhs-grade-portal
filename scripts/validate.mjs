import { readFile, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const required = [
  "index.html", "admin.html", "teacher.html", "student.html",
  "assets/styles.css", "assets/common.js", "assets/admin.js", "assets/teacher.js", "assets/student.js", "assets/school-logo.png",
  "api/config.js", "api/admin/users.js", "api/student-login.js", "api/_lib/student-credentials.js",
  "api/teacher/students.js", "supabase/schema.sql", "supabase/teacher_student_ownership_migration.sql",
  ".env.example", "vercel.json", "package.json", "README.md"
];
const failures = [];

for (const relative of required) {
  try { await access(path.join(root, relative)); }
  catch { failures.push(`Missing required file: ${relative}`); }
}

for (const relative of ["assets/common.js", "assets/admin.js", "assets/teacher.js", "assets/student.js", "api/config.js", "api/admin/users.js", "api/teacher/students.js", "api/student-login.js", "api/_lib/student-credentials.js"]) {
  const checked = spawnSync(process.execPath, ["--check", path.join(root, relative)], { encoding: "utf8" });
  if (checked.status !== 0) failures.push(`JavaScript syntax failed: ${relative}\n${checked.stderr.trim()}`);
}

for (const portal of ["admin", "teacher", "student"]) {
  const html = await readFile(path.join(root, `${portal}.html`), "utf8");
  const script = await readFile(path.join(root, `assets/${portal}.js`), "utf8");
  const idList = Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1]);
  const ids = new Set(idList);
  for (const id of ids) if (idList.filter(item => item === id).length > 1) failures.push(`${portal}.html contains duplicate #${id}`);
  const references = new Set(Array.from(script.matchAll(/\$\("#([A-Za-z][\w:-]*)"\)/g), match => match[1]));
  for (const id of references) if (!ids.has(id)) failures.push(`${portal}.js references missing #${id}`);
}

for (const relative of ["package.json", "vercel.json"]) {
  try { JSON.parse(await readFile(path.join(root, relative), "utf8")); }
  catch (error) { failures.push(`Invalid JSON in ${relative}: ${error.message}`); }
}

try {
  const vercelConfig = JSON.parse(await readFile(path.join(root, "vercel.json"), "utf8"));
  if (vercelConfig.cleanUrls !== true) failures.push("Vercel clean URLs are not enabled.");
} catch { /* Invalid JSON is reported above. */ }

const projectText = await Promise.all(required.filter(file => !file.endsWith(".png")).map(file => readFile(path.join(root, file), "utf8").catch(() => "")));
const combined = projectText.join("\n");
const runtimeText = await Promise.all(["admin.html", "teacher.html", "student.html", "assets/admin.js", "assets/teacher.js"].map(file => readFile(path.join(root, file), "utf8")));
if (/accept\s*=\s*["'][^"']*csv|writeFile\([^)]*\.csv|\.csv["']/i.test(runtimeText.join("\n"))) failures.push("CSV runtime support was found; this project is XLSX-only.");
if (/eyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}/.test(combined)) failures.push("A JWT-like secret appears to be committed.");
if (!combined.includes("enable row level security")) failures.push("Supabase Row Level Security is not enabled in the schema.");
if (!combined.includes("record_student_login_failure")) failures.push("Atomic student lockout function is missing.");
if (!combined.includes("student_access_hash")) failures.push("Student PIN hashing support is missing.");
if (!combined.includes("cdn.sheetjs.com/xlsx-0.20.3")) failures.push("The pinned XLSX browser library is missing.");
if (combined.includes("last name") || combined.includes("Last Name")) failures.push("A last-name student login reference remains.");
if (combined.includes("JNHS Ledger")) failures.push("The retired JNHS Ledger name remains.");
if (runtimeText.join("\n").includes("event.currentTarget.reset")) failures.push("An async submit handler still resets the transient event.currentTarget.");
if (!combined.includes('id="createStudentForm"') || !combined.includes('id="studentImportFile"')) failures.push("Teacher manual and XLSX student creation workflows are required.");
if (combined.includes('id="accountRole"') || combined.includes('id="accountStudentNumber"')) failures.push("The administrator portal still exposes student creation fields.");
if (!combined.includes('action: "create_teachers"') || !combined.includes('action: "create_students"')) failures.push("Separated administrator/teacher account APIs are missing.");

const browserText = await Promise.all(["index.html", "admin.html", "teacher.html", "student.html", "assets/common.js", "assets/admin.js", "assets/teacher.js", "assets/student.js"].map(file => readFile(path.join(root, file), "utf8")));
if (browserText.join("\n").includes("SUPABASE_SERVICE_ROLE_KEY") || browserText.join("\n").includes("STUDENT_PIN_SECRET")) failures.push("A server-only secret name appears in browser-delivered code.");

const credentialModule = await import(new URL("../api/_lib/student-credentials.js", import.meta.url));
const testSecret = "test-secret-that-is-longer-than-32-characters";
const firstHash = credentialModule.studentAccessHash("LRN-001", "482913", testSecret);
const secondHash = credentialModule.studentAccessHash("lrn-001", "482913", testSecret);
if (firstHash !== secondHash || firstHash.length !== 64) failures.push("Student credential hashing is not deterministic or correctly sized.");
if (credentialModule.secureHashEqual(firstHash, credentialModule.studentAccessHash("LRN-001", "482914", testSecret))) failures.push("Student credential comparison accepted an incorrect PIN.");
for (let count = 0; count < 100; count += 1) if (!/^\d{6}$/.test(credentialModule.generateStudentPin())) failures.push("PIN generation produced a value that is not six digits.");

if (failures.length) {
  console.error(`QA validation failed (${failures.length}):`);
  failures.forEach(item => console.error(`- ${item}`));
  process.exit(1);
}

console.log("QA validation passed: files, JavaScript syntax, DOM references, XLSX-only workflow, secret scan, and security markers.");
