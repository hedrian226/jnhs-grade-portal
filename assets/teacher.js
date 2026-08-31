import {
  $, $$, clean, normalize, el, setOptions, quarterLabel, formatGrade, formatDate,
  showToast, openDialog, closeDialog, bindDialogClosers, signInWithRole, restoreRole,
  signOut, callTeacherApi, enforcePasswordChange, setCellLabel
} from "./common.js";

let sessionContext;
let sections = [];
let subjects = [];
let assignments = [];
let enrollments = [];
let grades = [];
let pendingImport = [];
let pendingStudentImport = [];
let displayedStudentCredentials = [];

function suggestedSchoolYear() {
  const now = new Date();
  const start = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}–${start + 1}`;
}

function switchView(view) {
  $$(".view").forEach(panel => panel.classList.toggle("active", panel.dataset.page === view));
  $$(".nav-btn").forEach(button => {
    const active = button.dataset.view === view;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

function classLabel(assignment) {
  return `${assignment.section?.name || "Section"} · ${assignment.subject?.name || "Subject"}`;
}

function assignmentOptions() {
  return assignments.map(item => ({ id: item.id, name: `${classLabel(item)} · ${item.school_year}` }));
}

function enrollmentsForAssignment(assignmentId) {
  const assignment = assignments.find(item => item.id === assignmentId);
  if (!assignment) return [];
  return enrollments.filter(item => item.section_id === assignment.section_id && item.school_year === assignment.school_year);
}

function renderDashboard() {
  const studentIds = new Set(enrollments.map(item => item.student_id));
  $("#statSections").textContent = String(sections.length);
  $("#statSubjects").textContent = String(subjects.length);
  $("#statEnrolled").textContent = String(studentIds.size);
  $("#statPublished").textContent = String(grades.filter(item => item.status === "published").length);
  const container = $("#dashboardAssignments"); container.replaceChildren();
  assignments.forEach(assignment => {
    const count = enrollmentsForAssignment(assignment.id).length;
    const item = el("div", { className: "assignment-item" });
    item.append(el("strong", { text: classLabel(assignment) }), el("span", { text: `${assignment.school_year} · ${count} enrolled student${count === 1 ? "" : "s"}` }));
    container.append(item);
  });
  if (!assignments.length) container.append(el("div", { className: "empty", text: "No class & subject yet. Follow Steps 1, 2 and 3." }));

  const nextAction = $("#teacherNextAction");
  let next = { view: "classes", text: "Step 1: Add a section", context: "Start with Step 1: add your first section." };
  if (sections.length && !subjects.length) next = { view: "classes", text: "Step 2: Add a subject", context: "Your section is ready. Continue to Step 2." };
  else if (sections.length && subjects.length && !assignments.length) next = { view: "classes", text: "Step 3: Connect them", context: "Your section and subject are ready. Connect them in Step 3." };
  else if (assignments.length && !enrollments.length) next = { view: "enrollment", text: "Step 4: Add students", context: `${assignments.length === 1 ? "1 class & subject is" : `${assignments.length} classes & subjects are`} ready. Add students next.` };
  else if (assignments.length && enrollments.length) next = { view: "gradebook", text: "Step 5: Add grades", context: `${assignments.length === 1 ? "1 class & subject is" : `${assignments.length} classes & subjects are`} ready with ${studentIds.size} student${studentIds.size === 1 ? "" : "s"}.` };
  nextAction.dataset.go = next.view;
  nextAction.textContent = next.text;
  $("#dashboardContext").textContent = next.context;
}

function actionButton(text, action, id, danger = false) {
  const button = el("button", { className: `btn ${danger ? "btn-danger" : "btn-quiet"} btn-small`, text, attrs: { type: "button" } });
  button.dataset.action = action; button.dataset.id = id;
  return button;
}

function renderAssignmentSubjects() {
  const select = $("#assignmentSubject");
  const current = select.value;
  const section = sections.find(item => item.id === $("#assignmentSection").value);
  const matching = section ? subjects.filter(item => normalize(item.grade_level) === normalize(section.grade_level)) : [];
  const placeholder = !section ? "Choose a section first" : matching.length ? "Select your subject" : `No subjects for ${section.grade_level}`;
  setOptions(select, matching, { label: item => `${item.code} · ${item.name}`, placeholder, selected: current });
}

function renderClassSetup() {
  const sectionsBody = $("#sectionsBody"); sectionsBody.replaceChildren();
  sections.forEach(section => {
    const row = el("tr");
    const action = setCellLabel(el("td"), "Action"); action.append(actionButton("Remove", "remove-section", section.id, true));
    row.append(setCellLabel(el("td", { text: section.name }), "Section"), setCellLabel(el("td", { text: section.grade_level }), "Grade"), setCellLabel(el("td", { text: section.school_year }), "School year"), action);
    sectionsBody.append(row);
  });
  $("#sectionsEmpty").classList.toggle("hidden", sections.length > 0);

  const subjectsBody = $("#subjectsBody"); subjectsBody.replaceChildren();
  subjects.forEach(subject => {
    const row = el("tr");
    const action = setCellLabel(el("td"), "Action"); action.append(actionButton("Remove", "remove-subject", subject.id, true));
    row.append(setCellLabel(el("td", { text: subject.code }), "Code"), setCellLabel(el("td", { text: subject.name }), "Subject"), setCellLabel(el("td", { text: subject.grade_level }), "Grade"), action);
    subjectsBody.append(row);
  });
  $("#subjectsEmpty").classList.toggle("hidden", subjects.length > 0);

  const selectedSection = $("#assignmentSection").value;
  setOptions($("#assignmentSection"), sections, { label: item => `${item.name} · ${item.school_year}`, placeholder: "Select your section", selected: selectedSection });
  renderAssignmentSubjects();
  const body = $("#assignmentsBody"); body.replaceChildren();
  assignments.forEach(assignment => {
    const row = el("tr");
    const action = setCellLabel(el("td"), "Action"); action.append(actionButton("Remove", "remove-assignment", assignment.id, true));
    row.append(setCellLabel(el("td", { text: assignment.section?.name || "—" }), "Section"), setCellLabel(el("td", { text: assignment.subject?.name || "—" }), "Subject"), setCellLabel(el("td", { text: assignment.school_year }), "School year"), action);
    body.append(row);
  });
  $("#assignmentsEmpty").classList.toggle("hidden", assignments.length > 0);
}

function renderEnrollment() {
  for (const selector of ["#createStudentSection", "#enrollmentSection", "#studentImportSection"]) {
    const select = $(selector);
    const current = select.value;
    setOptions(select, sections, { label: item => `${item.name} · ${item.school_year}`, placeholder: "Select your section", selected: current });
  }
  const listFilter = $("#enrollmentListSection");
  const currentFilter = listFilter.value;
  setOptions(listFilter, sections, { label: item => `${item.name} · ${item.school_year}`, placeholder: "All my sections", selected: currentFilter });
  const sectionId = listFilter.value;
  const visible = sectionId ? enrollments.filter(item => item.section_id === sectionId) : enrollments;
  const pinListButton = $("#generateSectionPinList");
  const teacherOwnedStudents = visible.filter(item => item.student?.created_by === sessionContext.user.id);
  pinListButton.disabled = !sectionId || teacherOwnedStudents.length === 0;
  pinListButton.title = !sectionId
    ? "Select one section first"
    : teacherOwnedStudents.length
      ? "Generate new PINs and download an Excel list"
      : "Only the teacher who created a student account can generate its new PIN";
  const body = $("#enrollmentsBody"); body.replaceChildren();
  visible.forEach(enrollment => {
    const row = el("tr");
    const person = setCellLabel(el("td", { className: "person" }), "Student");
    person.append(el("strong", { text: enrollment.student?.full_name || "Student" }));
    const action = setCellLabel(el("td"), "Action");
    const wrap = el("div", { className: "row-actions" });
    if (enrollment.student?.created_by === sessionContext.user.id) wrap.append(actionButton("Reset PIN", "reset-student-pin", enrollment.student.id));
    wrap.append(actionButton("Remove", "remove-enrollment", enrollment.id, true));
    action.append(wrap);
    row.append(person, setCellLabel(el("td", { text: enrollment.student?.student_number || "—" }), "Student ID"), setCellLabel(el("td", { text: enrollment.section?.name || "—" }), "Section"), setCellLabel(el("td", { text: enrollment.school_year }), "School year"), action);
    body.append(row);
  });
  $("#enrollmentsEmpty").classList.toggle("hidden", visible.length > 0);
}

function gradeStatusPill(status) {
  return el("span", { className: `pill ${status === "published" ? "pill-green" : "pill-amber"}`, text: status });
}

function filteredGrades() {
  const query = normalize($("#gradeSearch").value);
  const assignmentId = $("#gradeAssignmentFilter").value;
  const quarter = $("#gradeQuarterFilter").value;
  const status = $("#gradeStatusFilter").value;
  return grades.filter(grade => !query || [grade.student?.full_name, grade.student?.student_number].some(value => normalize(value).includes(query)))
    .filter(grade => !assignmentId || grade.assignment_id === assignmentId)
    .filter(grade => quarter === "all" || String(grade.quarter) === quarter)
    .filter(grade => status === "all" || grade.status === status)
    .sort((a, b) => (a.student?.full_name || "").localeCompare(b.student?.full_name || "") || a.quarter - b.quarter);
}

function renderGradeFilters() {
  const current = $("#gradeAssignmentFilter").value;
  setOptions($("#gradeAssignmentFilter"), assignmentOptions(), { placeholder: "All classes & subjects", selected: current });
}

function renderGrades() {
  renderGradeFilters();
  const visible = filteredGrades();
  const body = $("#gradesBody"); body.replaceChildren();
  visible.forEach(grade => {
    const row = el("tr");
    const person = setCellLabel(el("td", { className: "person" }), "Student");
    person.append(el("strong", { text: grade.student?.full_name || "Student" }), el("span", { text: grade.student?.student_number || "—" }));
    const gradeCell = setCellLabel(el("td"), "Grade"); gradeCell.append(el("span", { className: "grade-value", text: formatGrade(grade.grade) }));
    const statusCell = setCellLabel(el("td"), "Status"); statusCell.append(gradeStatusPill(grade.status));
    const action = setCellLabel(el("td"), "Actions");
    const wrap = el("div", { className: "row-actions" });
    wrap.append(actionButton(grade.status === "published" ? "Unpublish" : "Publish", "toggle-grade", grade.id), actionButton("Edit", "edit-grade", grade.id), actionButton("Remove", "remove-grade", grade.id, true)); action.append(wrap);
    row.append(person, setCellLabel(el("td", { text: classLabel(grade.assignment || {}) }), "Class & Subject"), setCellLabel(el("td", { text: quarterLabel(grade.quarter) }), "Quarter"), gradeCell, statusCell, setCellLabel(el("td", { text: formatDate(grade.updated_at) }), "Updated"), action);
    body.append(row);
  });
  $("#gradesEmpty").classList.toggle("hidden", visible.length > 0);
}

function renderAll() {
  renderDashboard(); renderClassSetup(); renderEnrollment(); renderGrades();
}

async function loadData() {
  const client = sessionContext.client;
  const userId = sessionContext.user.id;
  const [sectionResult, subjectResult, assignmentResult, gradeResult] = await Promise.all([
    client.from("sections").select("id,name,grade_level,school_year,active,created_at").eq("created_by", userId).eq("active", true).order("name"),
    client.from("subjects").select("id,code,name,grade_level,active,created_at").eq("created_by", userId).eq("active", true).order("name"),
    client.from("teacher_assignments").select("id,teacher_id,section_id,subject_id,school_year,active,section:sections!teacher_assignments_section_id_fkey(id,name,grade_level,school_year),subject:subjects!teacher_assignments_subject_id_fkey(id,code,name,grade_level)").eq("teacher_id", userId).eq("active", true).order("created_at"),
    client.from("grades").select("id,student_id,teacher_id,assignment_id,quarter,grade,status,remarks,updated_at,student:profiles!grades_student_id_fkey(id,full_name,student_number),assignment:teacher_assignments!grades_assignment_id_fkey(id,section_id,subject_id,school_year,section:sections!teacher_assignments_section_id_fkey(id,name,school_year),subject:subjects!teacher_assignments_subject_id_fkey(id,code,name))").eq("teacher_id", userId).order("updated_at", { ascending: false })
  ]);
  for (const result of [sectionResult, subjectResult, assignmentResult, gradeResult]) if (result.error) throw result.error;
  sections = sectionResult.data || [];
  subjects = subjectResult.data || [];
  assignments = assignmentResult.data || [];
  grades = gradeResult.data || [];
  if (sections.length) {
    const enrollmentResult = await client.from("student_enrollments")
      .select("id,student_id,section_id,school_year,active,student:profiles!student_enrollments_student_id_fkey(id,created_by,full_name,student_number),section:sections!student_enrollments_section_id_fkey(id,name,school_year)")
      .in("section_id", sections.map(item => item.id)).eq("active", true).order("created_at");
    if (enrollmentResult.error) throw enrollmentResult.error;
    enrollments = enrollmentResult.data || [];
  } else enrollments = [];
  renderAll();
}

async function submitSection(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const record = { created_by: sessionContext.user.id, name: clean($("#sectionName").value), grade_level: clean($("#sectionGradeLevel").value), school_year: clean($("#sectionSchoolYear").value), active: true };
  const errorNode = $("#sectionError"); errorNode.textContent = "";
  if (!record.name || !record.grade_level || !record.school_year) { errorNode.textContent = "Complete all section fields."; return; }
  button.disabled = true;
  try {
    const { error } = await sessionContext.client.from("sections").upsert(record, { onConflict: "created_by,name,school_year" });
    if (error) throw error;
    form.reset(); $("#sectionSchoolYear").value = suggestedSchoolYear();
    await loadData(); showToast("Section created.");
  } catch (error) { errorNode.textContent = error.code === "23505" ? "You already created this section for that school year." : error.message; }
  finally { button.disabled = false; }
}

async function submitSubject(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const record = { created_by: sessionContext.user.id, code: clean($("#subjectCode").value).toUpperCase(), name: clean($("#subjectName").value), grade_level: clean($("#subjectGradeLevel").value), active: true };
  const errorNode = $("#subjectError"); errorNode.textContent = "";
  if (!record.code || !record.name || !record.grade_level) { errorNode.textContent = "Complete all subject fields."; return; }
  button.disabled = true;
  try {
    const { error } = await sessionContext.client.from("subjects").upsert(record, { onConflict: "created_by,code" });
    if (error) throw error;
    form.reset(); await loadData(); showToast("Subject created.");
  } catch (error) { errorNode.textContent = error.code === "23505" ? "You already created a subject with this code." : error.message; }
  finally { button.disabled = false; }
}

async function submitAssignment(event) {
  event.preventDefault();
  const button = event.submitter;
  const section = sections.find(item => item.id === $("#assignmentSection").value);
  const subject = subjects.find(item => item.id === $("#assignmentSubject").value);
  const errorNode = $("#assignmentError"); errorNode.textContent = "";
  if (!section || !subject) { errorNode.textContent = "Select both a section and subject."; return; }
  if (normalize(section.grade_level) !== normalize(subject.grade_level)) { errorNode.textContent = "The section and subject grade levels must match."; return; }
  button.disabled = true;
  try {
    const { error } = await sessionContext.client.from("teacher_assignments").upsert({ teacher_id: sessionContext.user.id, section_id: section.id, subject_id: subject.id, school_year: section.school_year, active: true }, { onConflict: "teacher_id,section_id,subject_id,school_year" });
    if (error) throw error;
    await loadData(); showToast("Class & subject saved.");
  } catch (error) { errorNode.textContent = error.code === "23505" ? "This class & subject already exists." : error.message; }
  finally { button.disabled = false; }
}

function renderStudentCredentials(credentials) {
  displayedStudentCredentials = credentials.map(item => ({ ...item }));
  const list = $("#studentCredentialList");
  list.replaceChildren();
  credentials.forEach(item => {
    const row = el("div", { className: "credential-row" });
    const heading = el("div", { className: "credential-heading" });
    heading.append(el("div", { className: "credential-mini-logo", attrs: { "aria-hidden": "true" } }), el("div", { text: "Jaen National High School · Private student credential" }));
    const person = el("div"); person.append(el("span", { text: `Student account · ${item.section || "Teacher section"}` }), el("strong", { text: item.fullName }));
    const login = el("div"); login.append(el("span", { text: "Student ID / LRN" }), el("strong", { text: item.login }));
    const secret = el("div"); secret.append(el("span", { text: "6-digit PIN" }), el("strong", { text: item.studentPin }));
    const instruction = el("div", { className: "credential-instruction", text: `Sign in at ${window.location.origin}/student. Keep this slip private.` });
    row.append(heading, person, login, secret, instruction);
    list.append(row);
  });
  $("#studentCredentialCard").classList.toggle("hidden", credentials.length === 0);
}

function clearStudentCredentials() {
  displayedStudentCredentials = [];
  $("#studentCredentialList").replaceChildren();
  $("#studentCredentialCard").classList.add("hidden");
}

function printStudentCredentials() {
  document.body.classList.add("print-credentials");
  window.print();
}

function downloadDisplayedStudentPins() {
  if (!displayedStudentCredentials.length) { showToast("Create or reset PINs first.", "error"); return false; }
  const rows = [["Student Name", "Student ID / LRN", "6-digit PIN", "Section", "School Year", "Student Login"],
    ...displayedStudentCredentials.map(item => [
      item.fullName,
      item.login,
      item.studentPin,
      item.section || "",
      item.schoolYear || "",
      `${window.location.origin}/student`
    ])];
  return createWorkbook(rows, "Student PINs", "jnhs-student-pin-list.xlsx");
}

async function generateSectionPinList() {
  const button = $("#generateSectionPinList");
  const sectionId = $("#enrollmentListSection").value;
  const section = sections.find(item => item.id === sectionId);
  if (!section) { showToast("Select one section first.", "error"); return; }
  const rows = enrollments.filter(item => item.section_id === sectionId);
  const ownedCount = rows.filter(item => item.student?.created_by === sessionContext.user.id).length;
  const otherTeacherCount = rows.length - ownedCount;
  if (!ownedCount) { showToast("You did not create any student accounts in this section.", "error"); return; }
  const warning = `Create a new PIN for ${ownedCount} student${ownedCount === 1 ? "" : "s"} in ${section.name}?\n\nTheir current PINs will immediately stop working. The new PIN list will download as an Excel file.${otherTeacherCount ? `\n\n${otherTeacherCount} student${otherTeacherCount === 1 ? "" : "s"} created by another teacher will be skipped.` : ""}`;
  if (!window.confirm(warning)) return;
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "Creating PIN list…";
  try {
    const result = await callTeacherApi({ action: "reset_section_student_pins", sectionId });
    const credentials = result.credentials || [];
    if (!credentials.length) throw new Error("No new PINs were created.");
    renderStudentCredentials(credentials);
    const downloaded = downloadDisplayedStudentPins();
    const notes = [];
    if (result.skipped) notes.push(`${result.skipped} skipped because another teacher created the account`);
    if (result.failed) notes.push(`${result.failed} failed`);
    showToast(`${credentials.length} new PIN${credentials.length === 1 ? "" : "s"} created${downloaded ? " and exported" : "; use Print slips because Excel could not download"}${notes.length ? `. ${notes.join("; ")}.` : "."}`,
      result.failed ? "error" : "success");
    $("#studentCredentialCard").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    showToast(error?.message || "The PIN list could not be created.", "error");
  } finally {
    button.textContent = originalText;
    renderEnrollment();
  }
}

async function createStudents(students) {
  const results = [];
  for (let index = 0; index < students.length; index += 20) {
    const batch = students.slice(index, index + 20);
    try {
      const result = await callTeacherApi({ action: "create_students", students: batch });
      results.push(...(result.results || []));
    } catch (error) {
      results.push(...batch.map(item => ({ status: "failed", role: "student", fullName: item.fullName, error: `${error.message} Check your enrolled-student list before retrying.` })));
    }
  }
  const created = results.filter(item => item.status === "created");
  const enrolled = results.filter(item => item.status === "enrolled");
  const failed = results.filter(item => item.status === "failed");
  if (created.length) renderStudentCredentials(created);
  await loadData();
  const summary = `${created.length} created; ${enrolled.length} existing enrolled; ${failed.length} failed.`;
  showToast(failed.length ? `${summary} ${failed[0].error}` : summary, failed.length ? "error" : "success");
  return { created, enrolled, failed };
}

async function submitCreateStudent(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const fullName = clean($("#createStudentName").value);
  const studentNumber = clean($("#createStudentNumber").value);
  const sectionId = $("#createStudentSection").value;
  const errorNode = $("#createStudentError"); errorNode.textContent = "";
  if (!sectionId) { errorNode.textContent = "Create and select a section first."; return; }
  if (!fullName || fullName.includes("@")) { errorNode.textContent = "Enter the student’s name, not an email address."; return; }
  if (!studentNumber) { errorNode.textContent = "Enter the Student ID/LRN."; return; }
  button.disabled = true;
  try {
    const result = await createStudents([{ fullName, studentNumber, sectionId }]);
    if (result.created.length || result.enrolled.length) form.reset();
  } catch (error) { errorNode.textContent = error?.message || "The student could not be created."; }
  finally { button.disabled = false; }
}

async function submitEnrollment(event) {
  event.preventDefault();
  const button = event.submitter;
  const sectionId = $("#enrollmentSection").value;
  const studentNumber = clean($("#enrollmentStudentNumber").value);
  const errorNode = $("#enrollmentError"); errorNode.textContent = "";
  if (!sectionId || !studentNumber) { errorNode.textContent = "Select a section and enter the exact Student ID/LRN."; return; }
  button.disabled = true;
  try {
    const { error } = await sessionContext.client.rpc("enroll_student_by_number", { p_student_number: studentNumber, p_section_id: sectionId });
    if (error) throw error;
    $("#enrollmentStudentNumber").value = ""; await loadData(); showToast("Student enrolled in your section.");
  } catch (error) { errorNode.textContent = error.message; }
  finally { button.disabled = false; }
}

async function handleSetupAction(button) {
  const action = button.dataset.action;
  const id = button.dataset.id;
  if (action === "reset-student-pin") {
    const enrollment = enrollments.find(item => item.student_id === id);
    if (!enrollment || !window.confirm(`Generate a new PIN for ${enrollment.student?.full_name || "this student"}?`)) return;
    button.disabled = true;
    try {
      const result = await callTeacherApi({ action: "reset_student_pin", userId: id });
      renderStudentCredentials([{ ...result.credential, section: enrollment.section?.name, schoolYear: enrollment.school_year }]);
      showToast("A new student PIN was generated. Print or give the slip privately.");
    } catch (error) { showToast(error?.message || "The PIN could not be reset.", "error"); }
    finally { button.disabled = false; }
    return;
  }
  let table;
  let confirmMessage;
  let successMessage;
  if (action === "remove-section") {
    const section = sections.find(item => item.id === id);
    if (assignments.some(item => item.section_id === id)) { showToast("Remove this section’s connected subjects first.", "error"); return; }
    table = "sections";
    confirmMessage = `Remove section “${section?.name || "this section"}” from your active list? Existing student accounts will not be deleted.`;
    successMessage = "Section removed from your active list.";
  } else if (action === "remove-subject") {
    const subject = subjects.find(item => item.id === id);
    if (assignments.some(item => item.subject_id === id)) { showToast("Remove this subject’s connected sections first.", "error"); return; }
    table = "subjects";
    confirmMessage = `Remove subject “${subject?.name || "this subject"}” from your active list?`;
    successMessage = "Subject removed from your active list.";
  } else if (action === "remove-assignment") {
    const assignment = assignments.find(item => item.id === id);
    if (grades.some(item => item.assignment_id === id)) { showToast("This class & subject has grade records and cannot be removed.", "error"); return; }
    table = "teacher_assignments";
    confirmMessage = `Remove “${classLabel(assignment || {})}” from your active list?`;
    successMessage = "Class & subject removed from your active list.";
  } else if (action === "remove-enrollment") {
    const enrollment = enrollments.find(item => item.id === id);
    table = "student_enrollments";
    confirmMessage = `Remove ${enrollment?.student?.full_name || "this student"} from ${enrollment?.section?.name || "this section"}? The student account and existing grades will not be deleted.`;
    successMessage = "Student removed from this section.";
  } else return;
  if (!window.confirm(confirmMessage)) return;
  button.disabled = true;
  try {
    const { error } = await sessionContext.client.from(table).update({ active: false }).eq("id", id);
    if (error) throw error;
    await loadData(); showToast(successMessage);
  } catch (error) { showToast(error.message, "error"); }
  finally { button.disabled = false; }
}

function populateGradeDialog(grade = null) {
  $("#gradeForm").reset();
  $("#editingGradeId").value = grade?.id || "";
  $("#gradeDialogTitle").textContent = grade ? "Edit grade" : "Add grade";
  setOptions($("#gradeAssignment"), assignmentOptions(), { placeholder: "Select class & subject", selected: grade?.assignment_id || "" });
  if (!grade && assignments.length === 1) $("#gradeAssignment").value = assignments[0].id;
  populateGradeStudents(grade?.student_id || "", grade?.student || null);
  $("#gradeQuarter").value = String(grade?.quarter || 1);
  $("#gradeValue").value = grade?.grade ?? "";
  $("#gradeStatus").value = grade?.status || "draft";
  $("#gradeRemarks").value = grade?.remarks || "";
  $("#gradeFormError").textContent = "";
}

function populateGradeStudents(selected = "", fallbackStudent = null) {
  const rows = enrollmentsForAssignment($("#gradeAssignment").value);
  const items = rows.map(item => item.student).filter(Boolean);
  if (fallbackStudent && !items.some(item => item.id === fallbackStudent.id)) items.push(fallbackStudent);
  setOptions($("#gradeStudent"), items, { label: item => `${item.full_name} · ${item.student_number}`, placeholder: rows.length ? "Select an enrolled student" : "No students enrolled", selected });
}

function openGradeForm(grade = null) {
  if (!assignments.length) { showToast("Complete Steps 1, 2 and 3 before adding grades.", "error"); switchView("classes"); return; }
  if (!enrollments.length) { showToast("Add at least one student before adding grades.", "error"); switchView("enrollment"); return; }
  populateGradeDialog(grade); openDialog($("#gradeDialog"));
}

async function saveGrade(event) {
  event.preventDefault();
  const button = event.submitter;
  const id = $("#editingGradeId").value;
  const assignmentId = $("#gradeAssignment").value;
  const studentId = $("#gradeStudent").value;
  const gradeValue = Number($("#gradeValue").value);
  const record = { teacher_id: sessionContext.user.id, assignment_id: assignmentId, student_id: studentId, quarter: Number($("#gradeQuarter").value), grade: gradeValue, status: $("#gradeStatus").value, remarks: clean($("#gradeRemarks").value) || null };
  const errorNode = $("#gradeFormError"); errorNode.textContent = "";
  if (!assignmentId || !studentId) { errorNode.textContent = "Select a class and enrolled student."; return; }
  if (!Number.isFinite(gradeValue) || gradeValue < 0 || gradeValue > 100) { errorNode.textContent = "Grade must be from 0 to 100."; return; }
  if (record.status === "published") {
    const existing = grades.find(item => item.id === id);
    const message = existing?.status === "published"
      ? "Save these changes? The student can see this published grade."
      : "Publish this grade now? The student will be able to see it.";
    if (!window.confirm(message)) return;
  }
  button.disabled = true;
  try {
    const query = id ? sessionContext.client.from("grades").update(record).eq("id", id) : sessionContext.client.from("grades").insert(record);
    const { error } = await query;
    if (error) throw error;
    closeDialog($("#gradeDialog")); await loadData(); showToast(id ? "Grade updated." : "Grade added.");
  } catch (error) { errorNode.textContent = error.code === "23505" ? "A grade already exists for this student, class and quarter." : error.message; }
  finally { button.disabled = false; }
}

async function handleGradeAction(button) {
  const grade = grades.find(item => item.id === button.dataset.id);
  if (!grade) return;
  if (button.dataset.action === "edit-grade") { openGradeForm(grade); return; }
  if (button.dataset.action === "remove-grade" && !window.confirm(`Remove the grade for ${grade.student?.full_name || "this student"}?`)) return;
  if (button.dataset.action === "toggle-grade") {
    const publishing = grade.status !== "published";
    const message = publishing
      ? `Publish ${grade.student?.full_name || "this student"}’s grade? The student will be able to see it.`
      : `Move ${grade.student?.full_name || "this student"}’s grade back to Draft? The student will no longer see it.`;
    if (!window.confirm(message)) return;
  }
  button.disabled = true;
  try {
    let result;
    if (button.dataset.action === "toggle-grade") result = await sessionContext.client.from("grades").update({ status: grade.status === "published" ? "draft" : "published" }).eq("id", grade.id);
    else if (button.dataset.action === "remove-grade") result = await sessionContext.client.from("grades").delete().eq("id", grade.id);
    if (result?.error) throw result.error;
    await loadData();
    if (button.dataset.action === "remove-grade") showToast("Grade removed.");
    else showToast(grade.status === "published" ? "Grade moved to Draft. The student can no longer see it." : "Grade Published. The student can now see it.");
  } catch (error) { showToast(error.message, "error"); }
  finally { button.disabled = false; }
}

function createWorkbook(rows, sheetName, filename) {
  if (typeof XLSX === "undefined") { showToast("Excel tools could not load.", "error"); return false; }
  const worksheet = XLSX.utils.aoa_to_sheet(rows); worksheet["!cols"] = rows[0].map(() => ({ wch: 20 }));
  const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  XLSX.writeFile(workbook, filename, { compression: true });
  return true;
}

function downloadStudentTemplate() {
  createWorkbook(
    [["Full Name", "Student ID"], ["Juan Dela Cruz", "402-1187"]],
    "Students",
    "jnhs-student-import-template.xlsx"
  );
}

async function parseStudentWorkbook(file) {
  pendingStudentImport = [];
  $("#studentImportError").textContent = "";
  if (!file) return;
  if (!$("#studentImportSection").value) { $("#studentImportError").textContent = "Select one of your sections before choosing the workbook."; return; }
  if (file.name.split(".").pop().toLowerCase() !== "xlsx") { $("#studentImportError").textContent = "Choose an .xlsx workbook."; return; }
  if (file.size > 5 * 1024 * 1024) { $("#studentImportError").textContent = "The workbook is larger than 5 MB."; return; }
  try {
    if (typeof XLSX === "undefined") throw new Error("Excel tools could not load.");
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", raw: false });
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: "", raw: false });
    const headers = (rows[0] || []).map(normalizeHeader);
    const index = aliases => headers.findIndex(header => aliases.includes(header));
    const map = { fullName: index(["fullname", "name", "studentname"]), studentNumber: index(["studentid", "studentnumber", "lrn"]) };
    if (map.fullName < 0 || map.studentNumber < 0) throw new Error("Full Name and Student ID columns are required.");
    const seen = new Set();
    pendingStudentImport = rows.slice(1).map((row, offset) => {
      const fullName = clean(row[map.fullName]);
      const studentNumber = clean(row[map.studentNumber]);
      const errors = [];
      if (!fullName) errors.push("Full Name is required");
      if (fullName.includes("@")) errors.push("Full Name must be a person’s name, not an email");
      if (fullName.length > 120) errors.push("Full Name is too long");
      if (!studentNumber) errors.push("Student ID is required");
      if (studentNumber.length > 64) errors.push("Student ID is too long");
      const key = normalize(studentNumber);
      if (key && seen.has(key)) errors.push("Duplicate Student ID in workbook");
      if (key) seen.add(key);
      return { rowNumber: offset + 2, fullName, studentNumber, errors };
    }).filter(item => item.fullName || item.studentNumber);
    if (pendingStudentImport.length > 500) throw new Error("Import up to 500 students per workbook.");
    renderStudentImport();
  } catch (error) { $("#studentImportError").textContent = error?.message || "The student workbook could not be read."; }
}

function renderStudentImport() {
  const body = $("#studentImportBody"); body.replaceChildren();
  pendingStudentImport.forEach(item => {
    const row = el("tr");
    row.append(
      setCellLabel(el("td", { text: String(item.rowNumber) }), "Row"),
      setCellLabel(el("td", { text: item.fullName || "—" }), "Name"),
      setCellLabel(el("td", { text: item.studentNumber || "—" }), "Student ID"),
      setCellLabel(el("td", { text: item.errors.length ? item.errors.join("; ") : "Ready" }), "Result")
    );
    body.append(row);
  });
  const valid = pendingStudentImport.filter(item => item.errors.length === 0).length;
  $("#studentImportPreview").classList.toggle("hidden", pendingStudentImport.length === 0);
  $("#confirmStudentImport").disabled = valid === 0;
}

function resetStudentImport() {
  pendingStudentImport = [];
  $("#studentImportFile").value = "";
  $("#studentImportPreview").classList.add("hidden");
  $("#studentImportBody").replaceChildren();
  $("#studentImportError").textContent = "";
}

async function confirmStudentImport() {
  const sectionId = $("#studentImportSection").value;
  const valid = pendingStudentImport.filter(item => item.errors.length === 0).map(item => ({ fullName: item.fullName, studentNumber: item.studentNumber, sectionId }));
  if (!sectionId) { $("#studentImportError").textContent = "Select the destination section."; return; }
  if (!valid.length) return;
  const button = $("#confirmStudentImport"); button.disabled = true;
  try {
    const result = await createStudents(valid);
    if (!result.failed.length) resetStudentImport();
  } catch (error) { showToast(error?.message || "Students could not be imported.", "error"); }
  finally { button.disabled = false; }
}

function exportGrades() {
  const rows = [["Student ID", "Student Name", "Section", "Subject", "School Year", "Quarter", "Grade", "Status"], ...filteredGrades().map(item => [item.student?.student_number, item.student?.full_name, item.assignment?.section?.name, item.assignment?.subject?.name, item.assignment?.school_year, quarterLabel(item.quarter), item.grade, item.status])];
  createWorkbook(rows, "Gradebook", "jnhs-teacher-gradebook.xlsx");
}

function downloadGradeTemplate() {
  const assignment = assignments[0];
  const student = assignment ? enrollmentsForAssignment(assignment.id)[0]?.student : null;
  const rows = [["Student ID", "Section", "Subject", "Quarter", "Grade", "Status"], [student?.student_number || "", assignment?.section?.name || "", assignment?.subject?.name || "", "First Quarter", 90, "draft"]];
  createWorkbook(rows, "Grade Import", "jnhs-grade-import-template.xlsx");
}

function normalizeHeader(value) { return normalize(value).replace(/[^a-z0-9]/g, ""); }
function parseQuarter(value) {
  const text = normalize(value);
  if (["1", "first", "firstquarter"].includes(text.replace(/\s/g, ""))) return 1;
  if (["2", "second", "secondquarter"].includes(text.replace(/\s/g, ""))) return 2;
  if (["3", "third", "thirdquarter"].includes(text.replace(/\s/g, ""))) return 3;
  if (["4", "fourth", "fourthquarter"].includes(text.replace(/\s/g, ""))) return 4;
  return 0;
}

async function parseGradeWorkbook(file) {
  pendingImport = []; $("#gradeImportError").textContent = "";
  if (!file) return;
  if (file.name.split(".").pop().toLowerCase() !== "xlsx") { $("#gradeImportError").textContent = "Choose an .xlsx workbook."; return; }
  if (file.size > 5 * 1024 * 1024) { $("#gradeImportError").textContent = "The workbook is larger than 5 MB."; return; }
  try {
    if (typeof XLSX === "undefined") throw new Error("Excel tools could not load.");
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: "", raw: false });
    const headers = (rows[0] || []).map(normalizeHeader);
    const index = aliases => headers.findIndex(header => aliases.includes(header));
    const map = { student: index(["studentid", "studentnumber", "lrn"]), section: index(["section"]), subject: index(["subject"]), quarter: index(["quarter", "period"]), grade: index(["grade", "finalgrade"]), status: index(["status"]) };
    if ([map.student, map.section, map.subject, map.quarter, map.grade].some(value => value < 0)) throw new Error("Student ID, Section, Subject, Quarter and Grade columns are required.");
    const seen = new Set();
    pendingImport = rows.slice(1).map((row, offset) => {
      const studentNumber = clean(row[map.student]); const sectionName = clean(row[map.section]); const subjectName = clean(row[map.subject]);
      const assignment = assignments.find(item => normalize(item.section?.name) === normalize(sectionName) && [normalize(item.subject?.name), normalize(item.subject?.code)].includes(normalize(subjectName)));
      const enrollment = assignment ? enrollmentsForAssignment(assignment.id).find(item => normalize(item.student?.student_number) === normalize(studentNumber)) : null;
      const quarter = parseQuarter(row[map.quarter]); const grade = Number(row[map.grade]); const rawStatus = map.status >= 0 ? normalize(row[map.status]) : "draft";
      const errors = [];
      if (!assignment) errors.push("Class & subject was not found in your account");
      if (assignment && !enrollment) errors.push("Student is not enrolled in this section");
      if (!quarter) errors.push("Quarter is invalid");
      if (!Number.isFinite(grade) || grade < 0 || grade > 100) errors.push("Grade must be 0–100");
      if (!["draft", "published", ""].includes(rawStatus)) errors.push("Status must be draft or published");
      const duplicateKey = assignment && enrollment && quarter ? `${assignment.id}|${enrollment.student_id}|${quarter}` : "";
      if (duplicateKey && seen.has(duplicateKey)) errors.push("Duplicate student, class and quarter in file");
      if (duplicateKey) seen.add(duplicateKey);
      return { rowNumber: offset + 2, studentNumber, sectionName, subjectName, quarter, grade, status: rawStatus === "published" ? "published" : "draft", assignment, enrollment, errors };
    }).filter(item => item.studentNumber || item.sectionName || item.subjectName);
    if (pendingImport.length > 2000) throw new Error("Import up to 2,000 grade rows per workbook.");
    renderGradeImport();
  } catch (error) { $("#gradeImportError").textContent = error.message; }
}

function renderGradeImport() {
  const body = $("#gradeImportBody"); body.replaceChildren();
  pendingImport.forEach(item => {
    const row = el("tr");
    row.append(setCellLabel(el("td", { text: String(item.rowNumber) }), "Row"), setCellLabel(el("td", { text: item.studentNumber }), "Student"), setCellLabel(el("td", { text: `${item.sectionName} · ${item.subjectName}` }), "Class & Subject"), setCellLabel(el("td", { text: Number.isFinite(item.grade) ? formatGrade(item.grade) : "—" }), "Grade"), setCellLabel(el("td", { text: item.errors.length ? item.errors.join("; ") : "Ready" }), "Result"));
    body.append(row);
  });
  const valid = pendingImport.filter(item => item.errors.length === 0).length;
  $("#gradeImportPreview").classList.toggle("hidden", pendingImport.length === 0);
  $("#confirmGradeImport").disabled = valid === 0;
}

function resetGradeImport() {
  pendingImport = []; $("#gradeImportFile").value = ""; $("#gradeImportPreview").classList.add("hidden"); $("#gradeImportBody").replaceChildren(); $("#gradeImportError").textContent = "";
}

async function confirmGradeImport() {
  const records = pendingImport.filter(item => item.errors.length === 0).map(item => ({ teacher_id: sessionContext.user.id, student_id: item.enrollment.student_id, assignment_id: item.assignment.id, quarter: item.quarter, grade: item.grade, status: item.status }));
  if (!records.length) return;
  const button = $("#confirmGradeImport"); button.disabled = true;
  try {
    const { error } = await sessionContext.client.from("grades").upsert(records, { onConflict: "student_id,assignment_id,quarter" });
    if (error) throw error;
    resetGradeImport(); await loadData(); switchView("gradebook"); showToast(`${records.length} grade row${records.length === 1 ? "" : "s"} imported.`);
  } catch (error) { showToast(error.message, "error"); }
  finally { button.disabled = false; }
}

async function openApp(context) {
  sessionContext = context;
  await enforcePasswordChange(context.profile);
  $("#teacherName").textContent = context.profile.full_name;
  $("#teacherEmailLabel").textContent = context.profile.email || "Teacher account";
  $("#teacherGreeting").textContent = `Good day, ${context.profile.full_name}.`;
  await loadData();
  $("#teacherAuth").classList.add("hidden"); $("#teacherApp").classList.remove("hidden");
}

async function initialize() {
  $("#sectionSchoolYear").value = suggestedSchoolYear();
  bindDialogClosers();
  $$(".nav-btn").forEach(button => button.addEventListener("click", () => switchView(button.dataset.view)));
  $$('[data-go]').forEach(button => button.addEventListener("click", () => switchView(button.dataset.go)));
  $("#sectionForm").addEventListener("submit", submitSection);
  $("#subjectForm").addEventListener("submit", submitSubject);
  $("#assignmentForm").addEventListener("submit", submitAssignment);
  $("#assignmentSection").addEventListener("change", renderAssignmentSubjects);
  $("#createStudentForm").addEventListener("submit", submitCreateStudent);
  $("#enrollmentForm").addEventListener("submit", submitEnrollment);
  $("#enrollmentListSection").addEventListener("change", renderEnrollment);
  $("#generateSectionPinList").addEventListener("click", generateSectionPinList);
  $("#clearStudentCredentials").addEventListener("click", clearStudentCredentials);
  $("#downloadStudentCredentials").addEventListener("click", downloadDisplayedStudentPins);
  $("#printStudentCredentials").addEventListener("click", printStudentCredentials);
  window.addEventListener("afterprint", () => document.body.classList.remove("print-credentials"));
  ["#sectionsBody", "#subjectsBody", "#assignmentsBody", "#enrollmentsBody"].forEach(selector => $(selector).addEventListener("click", event => { const button = event.target.closest("button[data-action]"); if (button) handleSetupAction(button); }));
  $("#openGradeDialog").addEventListener("click", () => openGradeForm());
  $("#gradeAssignment").addEventListener("change", () => populateGradeStudents());
  $("#gradeForm").addEventListener("submit", saveGrade);
  $("#gradesBody").addEventListener("click", event => { const button = event.target.closest("button[data-action]"); if (button) handleGradeAction(button); });
  ["#gradeSearch", "#gradeAssignmentFilter", "#gradeQuarterFilter", "#gradeStatusFilter"].forEach(selector => $(selector).addEventListener(selector === "#gradeSearch" ? "input" : "change", renderGrades));
  $("#exportGrades").addEventListener("click", exportGrades);
  $("#downloadStudentTemplate").addEventListener("click", downloadStudentTemplate);
  $("#studentImportFile").addEventListener("change", event => parseStudentWorkbook(event.target.files[0]));
  $("#cancelStudentImport").addEventListener("click", resetStudentImport);
  $("#confirmStudentImport").addEventListener("click", confirmStudentImport);
  ["dragenter", "dragover"].forEach(type => $("#studentImportDropZone").addEventListener(type, event => { event.preventDefault(); $("#studentImportDropZone").classList.add("drag"); }));
  ["dragleave", "drop"].forEach(type => $("#studentImportDropZone").addEventListener(type, event => { event.preventDefault(); $("#studentImportDropZone").classList.remove("drag"); }));
  $("#studentImportDropZone").addEventListener("drop", event => parseStudentWorkbook(event.dataTransfer.files[0]));
  $("#downloadGradeTemplate").addEventListener("click", downloadGradeTemplate);
  $("#gradeImportFile").addEventListener("change", event => parseGradeWorkbook(event.target.files[0]));
  $("#cancelGradeImport").addEventListener("click", resetGradeImport);
  $("#confirmGradeImport").addEventListener("click", confirmGradeImport);
  ["dragenter", "dragover"].forEach(type => $("#gradeDropZone").addEventListener(type, event => { event.preventDefault(); $("#gradeDropZone").classList.add("drag"); }));
  ["dragleave", "drop"].forEach(type => $("#gradeDropZone").addEventListener(type, event => { event.preventDefault(); $("#gradeDropZone").classList.remove("drag"); }));
  $("#gradeDropZone").addEventListener("drop", event => parseGradeWorkbook(event.dataTransfer.files[0]));
  $("#teacherLogout").addEventListener("click", () => signOut("/teacher"));
  $("#showTeacherPassword").addEventListener("change", event => {
    $("#teacherPassword").type = event.currentTarget.checked ? "text" : "password";
  });
  $("#showNewPasswords").addEventListener("change", event => {
    const type = event.currentTarget.checked ? "text" : "password";
    $("#newPassword").type = type;
    $("#confirmNewPassword").type = type;
  });
  $("#teacherLoginForm").addEventListener("submit", async event => {
    event.preventDefault(); const button = event.submitter; button.disabled = true; $("#teacherLoginError").textContent = "";
    try { await openApp(await signInWithRole(clean($("#teacherEmail").value), $("#teacherPassword").value, "teacher")); }
    catch (error) {
      $("#teacherLoginError").textContent = error?.message || "Sign-in failed.";
      $("#teacherPassword").value = "";
      $("#teacherPassword").focus();
    }
    finally { button.disabled = false; }
  });
  try { const restored = await restoreRole("teacher"); if (restored) await openApp(restored); }
  catch (error) { $("#teacherLoginError").textContent = error?.message || "The portal could not connect."; }
}

initialize();
