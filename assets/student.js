import {
  $, clean, el, quarterLabel, formatGrade, showToast,
  signInStudentWithPin, restoreRole, signOut, setCellLabel
} from "./common.js";

let sessionContext;
let grades = [];
let passingGrade = 75;

function visibleGrades() {
  const quarter = $("#studentQuarterFilter").value;
  return grades.filter(item => quarter === "all" || String(item.quarter) === quarter)
    .sort((a, b) => a.quarter - b.quarter || (a.assignment?.subject?.name || "").localeCompare(b.assignment?.subject?.name || ""));
}

function renderGrades() {
  const visible = visibleGrades();
  const body = $("#studentGradesBody"); body.replaceChildren();
  visible.forEach(item => {
    const passed = Number(item.grade) >= passingGrade;
    const gradeCell = setCellLabel(el("td"), "Grade"); gradeCell.append(el("span", { className: "grade-value", text: formatGrade(item.grade) }));
    const row = el("tr");
    row.append(
      setCellLabel(el("td", { text: item.assignment?.subject?.name || "Subject" }), "Subject"),
      setCellLabel(el("td", { text: item.assignment?.section?.name || "Section" }), "Section"),
      setCellLabel(el("td", { text: item.assignment?.school_year || "—" }), "School year"),
      setCellLabel(el("td", { text: quarterLabel(item.quarter) }), "Quarter"),
      gradeCell,
      setCellLabel(el("td", { text: item.remarks || (passed ? "Passed" : "Needs support") }), "Remarks")
    );
    body.append(row);
  });
  $("#studentGradesEmpty").classList.toggle("hidden", visible.length > 0);
  const average = visible.length ? visible.reduce((total, item) => total + Number(item.grade), 0) / visible.length : null;
  $("#studentAverage").textContent = average === null ? "—" : average.toFixed(1);
  $("#studentSubjectCount").textContent = String(new Set(visible.map(item => item.assignment?.subject_id || item.assignment?.subject?.id)).size);
  $("#studentStanding").textContent = average === null ? "—" : average >= passingGrade ? "Passed" : "Needs support";
}

async function loadGrades() {
  const client = sessionContext.client;
  const [gradeResult, settingsResult] = await Promise.all([
    client.from("grades").select("id,quarter,grade,status,remarks,updated_at,assignment:teacher_assignments!grades_assignment_id_fkey(id,subject_id,section_id,school_year,subject:subjects!teacher_assignments_subject_id_fkey(id,name,code),section:sections!teacher_assignments_section_id_fkey(id,name))").eq("student_id", sessionContext.user.id).eq("status", "published").order("quarter"),
    client.from("school_settings").select("passing_grade").eq("id", true).maybeSingle()
  ]);
  if (gradeResult.error) throw gradeResult.error;
  grades = gradeResult.data || [];
  if (!settingsResult.error && settingsResult.data) passingGrade = Number(settingsResult.data.passing_grade) || 75;
  renderGrades();
}

async function openApp(context) {
  sessionContext = context;
  $("#studentHeaderName").textContent = context.profile.full_name;
  $("#studentHeaderId").textContent = context.profile.student_number;
  $("#studentWelcomeName").textContent = context.profile.full_name;
  $("#studentWelcomeMeta").textContent = `Student ID / LRN: ${context.profile.student_number}`;
  $("#studentAuth").classList.add("hidden"); $("#studentApp").classList.remove("hidden");
  await loadGrades();
}

async function initialize() {
  $("#studentQuarterFilter").addEventListener("change", renderGrades);
  $("#printGrades").addEventListener("click", () => window.print());
  $("#studentLogout").addEventListener("click", () => signOut("student.html"));
  $("#studentLoginForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.submitter; button.disabled = true; $("#studentLoginError").textContent = "";
    try {
      const pin = clean($("#studentPin").value);
      if (!/^\d{6}$/.test(pin)) throw new Error("Enter the 6-digit PIN issued to you.");
      await openApp(await signInStudentWithPin($("#studentNumber").value, pin));
    } catch (error) {
      $("#studentLoginError").textContent = error?.message || "Sign-in failed.";
      $("#studentPin").value = "";
      $("#studentPin").focus();
    }
    finally { button.disabled = false; }
  });
  try { const restored = await restoreRole("student"); if (restored) await openApp(restored); }
  catch (error) { showToast(error?.message || "The portal could not connect.", "error"); }
}

initialize();
