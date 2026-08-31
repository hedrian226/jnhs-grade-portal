import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { decryptStudentPin, encryptStudentPin, generateStudentPin, studentAccessHash, studentAuthEmail } from "../_lib/student-credentials.js";

export const config = { maxDuration: 60 };

function clean(value) { return String(value ?? "").trim(); }
function normalize(value) { return clean(value).toLocaleLowerCase(); }
function escapeLikePattern(value) { return clean(value).replace(/[\\%_]/g, "\\$&"); }
function internalStudentPassword() {
  return `${crypto.randomBytes(24).toString("base64url")}!Aa1`;
}

async function verifyTeacher(admin, request) {
  const authorization = request.headers.authorization || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw Object.assign(new Error("Teacher authentication is required."), { status: 401 });
  const { data: { user }, error: userError } = await admin.auth.getUser(token);
  if (userError || !user) throw Object.assign(new Error("The teacher session is invalid or expired."), { status: 401 });
  const { data: profile, error: profileError } = await admin.from("profiles").select("id,role,active,must_change_password,full_name").eq("id", user.id).single();
  if (profileError || profile?.role !== "teacher" || !profile.active || profile.must_change_password) throw Object.assign(new Error("Active teacher access is required."), { status: 403 });
  return profile;
}

async function ownedSection(admin, teacherId, sectionId) {
  const { data, error } = await admin.from("sections").select("id,name,school_year").eq("id", sectionId).eq("created_by", teacherId).eq("active", true).maybeSingle();
  if (error || !data) throw new Error("Select an active section created by your teacher account.");
  return data;
}

async function logEvent(admin, actor, action, entityId, details) {
  await admin.from("audit_logs").insert({ actor_id: actor.id, action, entity_type: "profile", entity_id: entityId, details });
}

async function resetStudentPin(admin, target, pinSecret) {
  const generatedPin = generateStudentPin();
  const { error } = await admin.from("profiles").update({
    student_access_hash: studentAccessHash(target.student_number, generatedPin, pinSecret),
    student_pin_ciphertext: encryptStudentPin(generatedPin, pinSecret),
    failed_login_attempts: 0,
    locked_until: null
  }).eq("id", target.id);
  if (error) throw error;
  return {
    status: "created",
    id: target.id,
    role: "student",
    fullName: target.full_name,
    login: target.student_number,
    studentPin: generatedPin
  };
}

async function enroll(admin, actor, student, section) {
  const { error } = await admin.from("student_enrollments").upsert({
    student_id: student.id,
    section_id: section.id,
    school_year: section.school_year,
    created_by: actor.id,
    active: true
  }, { onConflict: "student_id,section_id,school_year" });
  if (error) throw error;
}

async function createOrEnrollStudent(admin, actor, input, pinSecret) {
  const fullName = clean(input.fullName);
  const studentNumber = clean(input.studentNumber).toUpperCase();
  const sectionId = clean(input.sectionId);
  if (!fullName || fullName.includes("@") || fullName.length > 120) throw new Error("Enter the student’s full name, not an email address.");
  if (!studentNumber || studentNumber.length > 64) throw new Error("Student ID/LRN is required and must be 64 characters or fewer.");
  if (!sectionId) throw new Error("Choose a section for this student.");
  const section = await ownedSection(admin, actor.id, sectionId);

  const { data: existing, error: existingError } = await admin.from("profiles")
    .select("id,role,full_name,student_number,active,created_by")
    .ilike("student_number", escapeLikePattern(studentNumber))
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) {
    if (existing.role !== "student" || !existing.active) throw new Error("This Student ID/LRN is unavailable. Contact the administrator.");
    if (normalize(existing.full_name) !== normalize(fullName)) throw new Error("This Student ID/LRN already belongs to a different student name.");
    await enroll(admin, actor, existing, section);
    await logEvent(admin, actor, "existing_student_enrolled", existing.id, { student_number: studentNumber, section: section.name, school_year: section.school_year });
    return { status: "enrolled", id: existing.id, role: "student", fullName: existing.full_name, login: existing.student_number, section: section.name };
  }

  const authEmail = studentAuthEmail(studentNumber);
  const generatedPin = generateStudentPin();
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: authEmail,
    password: internalStudentPassword(),
    email_confirm: true,
    app_metadata: { role: "student" },
    user_metadata: { full_name: fullName, student_number: studentNumber }
  });
  if (createError || !created.user) throw new Error(createError?.message || "Student authentication account creation failed.");
  try {
    const student = { id: created.user.id, full_name: fullName, student_number: studentNumber };
    const { error: profileError } = await admin.from("profiles").upsert({
      id: student.id,
      created_by: actor.id,
      role: "student",
      full_name: fullName,
      email: null,
      student_number: studentNumber,
      student_access_hash: studentAccessHash(studentNumber, generatedPin, pinSecret),
      student_pin_ciphertext: encryptStudentPin(generatedPin, pinSecret),
      active: true,
      must_change_password: false,
      failed_login_attempts: 0,
      locked_until: null
    }, { onConflict: "id" });
    if (profileError) throw profileError;
    await enroll(admin, actor, student, section);
    await logEvent(admin, actor, "student_account_created", student.id, { role: "student", name: fullName, login: studentNumber, section: section.name, school_year: section.school_year });
    return { status: "created", id: student.id, role: "student", fullName, login: studentNumber, studentPin: generatedPin, section: section.name, schoolYear: section.school_year };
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
  if (!url || !serviceKey || !pinSecret || pinSecret.length < 32) return response.status(503).json({ error: "Student account security is not configured." });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const actor = await verifyTeacher(admin, request);
    const action = clean(request.body?.action);
    if (action === "create_students") {
      const students = Array.isArray(request.body?.students) ? request.body.students : [];
      if (!students.length) return response.status(400).json({ error: "At least one student is required." });
      if (students.length > 25) return response.status(400).json({ error: "Create no more than 25 students per request." });
      const results = [];
      for (const input of students) {
        try { results.push(await createOrEnrollStudent(admin, actor, input, pinSecret)); }
        catch (error) { results.push({ status: "failed", role: "student", fullName: clean(input.fullName), error: error.message }); }
      }
      return response.status(200).json({ results });
    }
    if (action === "reset_student_pin") {
      const userId = clean(request.body?.userId);
      if (!userId) return response.status(400).json({ error: "Student account is required." });
      const { data: target, error: targetError } = await admin.from("profiles").select("id,role,full_name,student_number,active,created_by").eq("id", userId).eq("role", "student").maybeSingle();
      if (targetError || !target || !target.active) return response.status(404).json({ error: "The active student account was not found." });
      if (target.created_by !== actor.id) return response.status(403).json({ error: "Only the teacher who created this student account can reset its PIN." });
      const credential = await resetStudentPin(admin, target, pinSecret);
      await logEvent(admin, actor, "student_pin_reset", target.id, { login: target.student_number });
      return response.status(200).json({ credential });
    }
    if (action === "export_section_student_pins") {
      const sectionId = clean(request.body?.sectionId);
      if (!sectionId) return response.status(400).json({ error: "Choose one of your sections first." });
      const section = await ownedSection(admin, actor.id, sectionId);
      const { data: enrollmentRows, error: enrollmentError } = await admin.from("student_enrollments")
        .select("student_id")
        .eq("section_id", section.id)
        .eq("school_year", section.school_year)
        .eq("active", true);
      if (enrollmentError) throw enrollmentError;
      const studentIds = [...new Set((enrollmentRows || []).map(item => item.student_id).filter(Boolean))];
      if (!studentIds.length) return response.status(400).json({ error: "This section has no enrolled students." });
      if (studentIds.length > 100) return response.status(400).json({ error: "Export PIN lists for no more than 100 students at a time." });

      const { data: studentRows, error: studentError } = await admin.from("profiles")
        .select("id,role,full_name,student_number,student_pin_ciphertext,active,created_by")
        .in("id", studentIds);
      if (studentError) throw studentError;
      const ownedStudents = (studentRows || []).filter(item => item.role === "student" && item.active && item.created_by === actor.id);
      const skipped = studentIds.length - ownedStudents.length;
      if (!ownedStudents.length) return response.status(403).json({ error: "None of these student accounts were created by you. Only the creating teacher can export their PINs." });

      const credentials = [];
      let unavailable = 0;
      for (const target of ownedStudents) {
        if (!target.student_pin_ciphertext) { unavailable += 1; continue; }
        try {
          credentials.push({
            status: "existing",
            id: target.id,
            role: "student",
            fullName: target.full_name,
            login: target.student_number,
            studentPin: decryptStudentPin(target.student_pin_ciphertext, pinSecret),
            section: section.name,
            schoolYear: section.school_year
          });
        } catch {
          unavailable += 1;
        }
      }
      if (!credentials.length) return response.status(409).json({ error: "No existing PINs are available yet. For an old account, let the student sign in successfully once or reset its PIN once; after that, it can be exported without changing again." });
      await admin.from("audit_logs").insert({
        actor_id: actor.id,
        action: "section_student_pins_exported",
        entity_type: "section",
        entity_id: section.id,
        details: { section: section.name, school_year: section.school_year, exported: credentials.length, unavailable, skipped }
      });
      return response.status(200).json({
        credentials,
        skipped,
        unavailable,
        section: { id: section.id, name: section.name, schoolYear: section.school_year }
      });
    }
    return response.status(400).json({ error: "Unsupported teacher action." });
  } catch (error) {
    return response.status(error.status || 500).json({ error: error.message || "Teacher request failed." });
  }
}
