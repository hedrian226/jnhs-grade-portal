import { createClient } from "@supabase/supabase-js";
import { encryptStudentPin, secureHashEqual, studentAccessHash, studentAuthEmail } from "./_lib/student-credentials.js";

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

function clean(value) { return String(value ?? "").trim(); }

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store, max-age=0");
  if (request.method !== "POST") return response.status(405).json({ error: "Method not allowed." });
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const pinSecret = process.env.STUDENT_PIN_SECRET;
  if (!url || !serviceKey || !pinSecret || pinSecret.length < 32) return response.status(503).json({ error: "Student login is not configured." });
  const studentNumber = clean(request.body?.studentNumber).toUpperCase();
  const pin = clean(request.body?.pin);
  if (!studentNumber || studentNumber.length > 64 || !/^\d{6}$/.test(pin)) return response.status(400).json({ error: "Enter the Student ID/LRN and 6-digit PIN." });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("id,active,student_access_hash,student_pin_ciphertext,failed_login_attempts,locked_until")
    .eq("student_number", studentNumber).eq("role", "student").maybeSingle();
  if (profileError) return response.status(500).json({ error: "Student login could not be verified." });
  if (!profile || !profile.active) return response.status(401).json({ error: "The Student ID/LRN or PIN is incorrect." });
  const lockedUntil = profile.locked_until ? new Date(profile.locked_until) : null;
  if (lockedUntil && lockedUntil.getTime() > Date.now()) {
    const minutes = Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 60_000));
    return response.status(429).json({ error: `Too many failed attempts. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.` });
  }
  const verified = secureHashEqual(profile.student_access_hash, studentAccessHash(studentNumber, pin, pinSecret));
  if (!verified) {
    const { data: failureResult, error: failureError } = await admin.rpc("record_student_login_failure", {
      p_profile_id: profile.id,
      p_max_attempts: MAX_ATTEMPTS,
      p_lock_minutes: LOCK_MINUTES
    });
    if (failureError) return response.status(500).json({ error: "Student login could not be verified." });
    const failure = Array.isArray(failureResult) ? failureResult[0] : failureResult;
    const shouldLock = Boolean(failure?.is_locked);
    if (shouldLock) {
      await admin.from("audit_logs").insert({
        actor_id: null,
        action: "student_account_locked",
        entity_type: "profile",
        entity_id: profile.id,
        details: { student_number: studentNumber, lock_minutes: LOCK_MINUTES }
      });
    }
    return response.status(401).json({ error: shouldLock ? `Too many failed attempts. This account is locked for ${LOCK_MINUTES} minutes.` : "The Student ID/LRN or PIN is incorrect." });
  }
  const successfulLoginUpdate = { failed_login_attempts: 0, locked_until: null, last_login_at: new Date().toISOString() };
  if (!profile.student_pin_ciphertext) successfulLoginUpdate.student_pin_ciphertext = encryptStudentPin(pin, pinSecret);
  const { error: resetError } = await admin.from("profiles").update(successfulLoginUpdate).eq("id", profile.id);
  if (resetError) return response.status(500).json({ error: "Student login could not be verified." });
  const email = studentAuthEmail(studentNumber);
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = linkData?.properties?.hashed_token;
  if (linkError || !tokenHash) return response.status(500).json({ error: "A secure student session could not be created." });
  return response.status(200).json({ tokenHash });
}
