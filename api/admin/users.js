import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export const config = { maxDuration: 60 };

function clean(value) { return String(value ?? "").trim(); }
function normalize(value) { return clean(value).toLocaleLowerCase(); }
function teacherTemporaryPassword() {
  return `Jn!${crypto.randomInt(100000, 999999)}${crypto.randomBytes(3).toString("hex")}Aa`;
}

async function verifyAdministrator(admin, request) {
  const authorization = request.headers.authorization || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw Object.assign(new Error("Administrator authentication is required."), { status: 401 });
  const { data: { user }, error: userError } = await admin.auth.getUser(token);
  if (userError || !user) throw Object.assign(new Error("The administrator session is invalid or expired."), { status: 401 });
  const { data: profile, error: profileError } = await admin.from("profiles").select("id,role,active,must_change_password,full_name").eq("id", user.id).single();
  if (profileError || profile?.role !== "admin" || !profile.active || profile.must_change_password) throw Object.assign(new Error("Administrator access is required."), { status: 403 });
  return profile;
}

async function logEvent(admin, actor, action, entityId, details) {
  await admin.from("audit_logs").insert({ actor_id: actor.id, action, entity_type: "profile", entity_id: entityId, details });
}

async function createTeacher(admin, actor, input) {
  const fullName = clean(input.fullName);
  const email = normalize(input.email);
  if (!fullName || fullName.includes("@") || fullName.length > 120) throw new Error("Enter the teacher’s full name, not an email address.");
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid teacher email.");
  const password = teacherTemporaryPassword();
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: "teacher" },
    user_metadata: { full_name: fullName }
  });
  if (createError || !created.user) throw new Error(createError?.message || "Teacher authentication account creation failed.");
  try {
    const { error: profileError } = await admin.from("profiles").upsert({
      id: created.user.id,
      created_by: actor.id,
      role: "teacher",
      full_name: fullName,
      email,
      student_number: null,
      student_access_hash: null,
      active: true,
      must_change_password: true
    }, { onConflict: "id" });
    if (profileError) throw profileError;
    await logEvent(admin, actor, "teacher_account_created", created.user.id, { role: "teacher", name: fullName, login: email });
    return { status: "created", id: created.user.id, role: "teacher", fullName, login: email, temporaryPassword: password };
  } catch (error) {
    await admin.auth.admin.deleteUser(created.user.id);
    throw error;
  }
}

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store, max-age=0");
  if (request.method !== "POST") return response.status(405).json({ error: "Method not allowed." });
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return response.status(503).json({ error: "Server environment variables are incomplete." });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const actor = await verifyAdministrator(admin, request);
    const action = clean(request.body?.action);
    if (action === "create_teachers") {
      const teachers = Array.isArray(request.body?.teachers) ? request.body.teachers : [];
      if (!teachers.length) return response.status(400).json({ error: "At least one teacher is required." });
      if (teachers.length > 25) return response.status(400).json({ error: "Create no more than 25 teachers per request." });
      const results = [];
      for (const input of teachers) {
        try { results.push(await createTeacher(admin, actor, input)); }
        catch (error) { results.push({ status: "failed", role: "teacher", fullName: clean(input.fullName), error: error.message }); }
      }
      return response.status(200).json({ results });
    }

    const userId = clean(request.body?.userId);
    if (!userId) return response.status(400).json({ error: "Target teacher account is required." });
    const { data: target, error: targetError } = await admin.from("profiles").select("id,role,full_name,email,active").eq("id", userId).eq("role", "teacher").single();
    if (targetError || !target) return response.status(404).json({ error: "The teacher account was not found." });
    if (action === "reset_password") {
      const password = teacherTemporaryPassword();
      const { error } = await admin.auth.admin.updateUserById(target.id, { password });
      if (error) throw error;
      await admin.from("profiles").update({ must_change_password: true }).eq("id", target.id);
      await logEvent(admin, actor, "teacher_password_reset", target.id, { login: target.email });
      return response.status(200).json({ credential: { status: "created", id: target.id, role: "teacher", fullName: target.full_name, login: target.email, temporaryPassword: password } });
    }
    if (action === "set_active") {
      if (typeof request.body?.active !== "boolean") return response.status(400).json({ error: "Account status must be true or false." });
      const active = request.body.active;
      const { error: authError } = await admin.auth.admin.updateUserById(target.id, { ban_duration: active ? "none" : "876000h" });
      if (authError) throw authError;
      const { error: profileError } = await admin.from("profiles").update({ active }).eq("id", target.id);
      if (profileError) throw profileError;
      await logEvent(admin, actor, "teacher_account_status_changed", target.id, { login: target.email, active });
      return response.status(200).json({ active });
    }
    return response.status(400).json({ error: "Unsupported administrator action." });
  } catch (error) {
    return response.status(error.status || 500).json({ error: error.message || "Administrator request failed." });
  }
}
