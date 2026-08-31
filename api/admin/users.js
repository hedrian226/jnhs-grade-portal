import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { generateStudentPin, studentAccessHash, studentAuthEmail } from "../_lib/student-credentials.js";

export const config = { maxDuration: 60 };

function clean(value) { return String(value ?? "").trim(); }
function normalize(value) { return clean(value).toLocaleLowerCase(); }
function teacherTemporaryPassword() {
  return `Jn!${crypto.randomInt(100000, 999999)}${crypto.randomBytes(3).toString("hex")}Aa`;
}
function internalStudentPassword() {
  return `${crypto.randomBytes(24).toString("base64url")}!Aa1`;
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

async function createOneUser(admin, actor, input, pinSecret) {
  const role = normalize(input.role);
  const fullName = clean(input.fullName);
  const email = normalize(input.email);
  const studentNumber = clean(input.studentNumber);
  if (!["teacher", "student"].includes(role)) throw new Error("Role must be teacher or student.");
  if (!fullName || fullName.length > 120) throw new Error("Full name is required and must be 120 characters or fewer.");
  if (role === "teacher" && (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error("Enter a valid teacher email.");
  if (role === "student" && (!studentNumber || studentNumber.length > 64)) throw new Error("Student ID/LRN is required and must be 64 characters or fewer.");
  const authEmail = role === "student" ? studentAuthEmail(studentNumber) : email;
  if (!authEmail) throw new Error("The login identifier is invalid.");
  const password = role === "teacher" ? teacherTemporaryPassword() : internalStudentPassword();
  const generatedPin = role === "student" ? generateStudentPin() : null;
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: authEmail,
    password,
    email_confirm: true,
    app_metadata: { role },
    user_metadata: { full_name: fullName, student_number: role === "student" ? studentNumber : null }
  });
  if (createError || !created.user) throw new Error(createError?.message || "Authentication account creation failed.");
  try {
    const profileRecord = {
      id: created.user.id,
      role,
      full_name: fullName,
      email: role === "teacher" ? email : null,
      student_number: role === "student" ? studentNumber : null,
      student_access_hash: role === "student" ? studentAccessHash(studentNumber, generatedPin, pinSecret) : null,
      active: true,
      must_change_password: role === "teacher"
    };
    const { error: profileError } = await admin.from("profiles").upsert(profileRecord, { onConflict: "id" });
    if (profileError) throw profileError;
    const login = role === "student" ? studentNumber : email;
    await logEvent(admin, actor, "account_created", created.user.id, { role, name: fullName, login });
    return {
      status: "created",
      id: created.user.id,
      role,
      fullName,
      login,
      temporaryPassword: role === "teacher" ? password : null,
      studentPin: generatedPin
    };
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
  const pinSecret = process.env.STUDENT_PIN_SECRET;
  if (!url || !serviceKey || !pinSecret || pinSecret.length < 32) return response.status(503).json({ error: "Server environment variables are incomplete." });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const actor = await verifyAdministrator(admin, request);
    const action = clean(request.body?.action);
    if (action === "create_users") {
      const users = Array.isArray(request.body?.users) ? request.body.users : [];
      if (!users.length) return response.status(400).json({ error: "At least one account is required." });
      if (users.length > 25) return response.status(400).json({ error: "Create no more than 25 accounts per request." });
      const results = [];
      for (const input of users) {
        try { results.push(await createOneUser(admin, actor, input, pinSecret)); }
        catch (error) { results.push({ status: "failed", role: normalize(input.role), fullName: clean(input.fullName), error: error.message }); }
      }
      return response.status(200).json({ results });
    }
    const userId = clean(request.body?.userId);
    if (!userId) return response.status(400).json({ error: "Target account is required." });
    const { data: target, error: targetError } = await admin.from("profiles").select("id,role,full_name,email,student_number,active").eq("id", userId).single();
    if (targetError || !target || target.role === "admin") return response.status(404).json({ error: "The target account was not found." });
    const login = target.role === "student" ? target.student_number : target.email;
    if (action === "reset_password") {
      if (target.role !== "teacher") return response.status(400).json({ error: "Use Reset PIN for student accounts." });
      const password = teacherTemporaryPassword();
      const { error } = await admin.auth.admin.updateUserById(target.id, { password });
      if (error) throw error;
      await admin.from("profiles").update({ must_change_password: true }).eq("id", target.id);
      await logEvent(admin, actor, "password_reset", target.id, { login });
      return response.status(200).json({ credential: { status: "created", id: target.id, role: target.role, fullName: target.full_name, login, temporaryPassword: password } });
    }
    if (action === "reset_student_pin") {
      if (target.role !== "student") return response.status(400).json({ error: "This action is only for student accounts." });
      const generatedPin = generateStudentPin();
      const { error } = await admin.from("profiles").update({ student_access_hash: studentAccessHash(target.student_number, generatedPin, pinSecret), failed_login_attempts: 0, locked_until: null }).eq("id", target.id);
      if (error) throw error;
      await logEvent(admin, actor, "student_pin_reset", target.id, { login });
      return response.status(200).json({ credential: { status: "created", id: target.id, role: "student", fullName: target.full_name, login, studentPin: generatedPin } });
    }
    if (action === "set_active") {
      if (typeof request.body?.active !== "boolean") return response.status(400).json({ error: "Account status must be true or false." });
      const active = request.body.active;
      const { error: authError } = await admin.auth.admin.updateUserById(target.id, { ban_duration: active ? "none" : "876000h" });
      if (authError) throw authError;
      const { error: profileError } = await admin.from("profiles").update({ active, failed_login_attempts: 0, locked_until: null }).eq("id", target.id);
      if (profileError) throw profileError;
      await logEvent(admin, actor, "account_status_changed", target.id, { login, active });
      return response.status(200).json({ active });
    }
    return response.status(400).json({ error: "Unsupported administrator action." });
  } catch (error) {
    return response.status(error.status || 500).json({ error: error.message || "Administrator request failed." });
  }
}
