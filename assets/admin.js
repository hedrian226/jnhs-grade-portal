import {
  $, $$, clean, normalize, el, formatDate, showToast, signInWithRole, restoreRole,
  signOut, callAdminApi, enforcePasswordChange, setCellLabel
} from "./common.js";

let sessionContext;
let accounts = [];
let auditEvents = [];
let pendingImport = [];

function switchView(view) {
  $$(".view").forEach(panel => panel.classList.toggle("active", panel.dataset.page === view));
  $$(".nav-btn").forEach(button => button.classList.toggle("active", button.dataset.view === view));
}

function accountLogin(account) {
  return account.role === "student" ? account.student_number : account.email;
}

function pill(text, className) {
  return el("span", { className: `pill ${className}`, text });
}

function renderStats() {
  $("#statTeachers").textContent = String(accounts.filter(account => account.role === "teacher").length);
  $("#statStudents").textContent = String(accounts.filter(account => account.role === "student").length);
  $("#statActive").textContent = String(accounts.filter(account => account.active).length);
  $("#statPasswordChanges").textContent = String(accounts.filter(account => account.must_change_password).length);
}

function renderAccounts() {
  const query = normalize($("#accountSearch").value);
  const visible = accounts.filter(account => account.role !== "admin")
    .filter(account => !query || [account.full_name, account.email, account.student_number, account.role].some(value => normalize(value).includes(query)));
  const body = $("#accountsBody");
  body.replaceChildren();
  visible.forEach(account => {
    const row = el("tr");
    const person = setCellLabel(el("td", { className: "person" }), "Name");
    person.append(el("strong", { text: account.full_name }), el("span", { text: account.id.slice(0, 8) }));
    const role = setCellLabel(el("td"), "Role"); role.append(pill(account.role, account.role === "teacher" ? "pill-blue" : "pill-amber"));
    const login = setCellLabel(el("td", { text: accountLogin(account) || "—" }), "Login");
    const status = setCellLabel(el("td"), "Status"); status.append(pill(account.active ? "Active" : "Deactivated", account.active ? "pill-green" : "pill-red"));
    if (account.must_change_password && account.active) status.append(document.createTextNode(" "), pill("Temporary password", "pill-amber"));
    const created = setCellLabel(el("td", { text: formatDate(account.created_at) }), "Created");
    const actionsCell = setCellLabel(el("td"), "Actions");
    const actionWrap = el("div", { className: "row-actions" });
    const reset = el("button", { className: "btn btn-quiet btn-small", text: account.role === "student" ? "Reset PIN" : "Reset password", attrs: { type: "button" } });
    reset.dataset.action = account.role === "student" ? "reset-pin" : "reset"; reset.dataset.id = account.id;
    const toggle = el("button", { className: `btn ${account.active ? "btn-danger" : "btn-secondary"} btn-small`, text: account.active ? "Deactivate" : "Reactivate", attrs: { type: "button" } });
    toggle.dataset.action = "toggle"; toggle.dataset.id = account.id; toggle.dataset.active = String(!account.active);
    actionWrap.append(reset, toggle); actionsCell.append(actionWrap);
    row.append(person, role, login, status, created, actionsCell); body.append(row);
  });
  $("#accountsEmpty").classList.toggle("hidden", visible.length > 0);
}

function auditDescription(event) {
  const details = event.details || {};
  if (event.action === "account_created") return `${details.role || "Account"}: ${details.login || details.name || "created"}`;
  if (event.action === "password_reset") return `Temporary password issued for ${details.login || "an account"}`;
  if (event.action === "student_pin_reset") return `New 6-digit PIN issued for ${details.login || "a student"}`;
  if (event.action === "student_account_locked") return `${details.student_number || "Student account"} locked for ${details.lock_minutes || 15} minutes after repeated failed attempts`;
  if (event.action === "account_status_changed") return `${details.login || "Account"} ${details.active ? "reactivated" : "deactivated"}`;
  return details.message || event.entity_type || "Account activity";
}

function renderAudit() {
  const body = $("#auditBody"); body.replaceChildren();
  auditEvents.forEach(event => {
    const row = el("tr");
    row.append(
      setCellLabel(el("td", { text: formatDate(event.created_at) }), "Date"),
      setCellLabel(el("td", { text: event.actor?.full_name || "Administrator" }), "Administrator"),
      setCellLabel(el("td", { text: event.action.replaceAll("_", " ") }), "Action"),
      setCellLabel(el("td", { text: auditDescription(event) }), "Details")
    );
    body.append(row);
  });
  $("#auditEmpty").classList.toggle("hidden", auditEvents.length > 0);
  const recent = $("#recentAudit"); recent.replaceChildren();
  auditEvents.slice(0, 5).forEach(event => {
    const item = el("div", { className: "assignment-item" });
    item.append(el("strong", { text: event.action.replaceAll("_", " ") }), el("span", { text: `${auditDescription(event)} · ${formatDate(event.created_at)}` }));
    recent.append(item);
  });
  if (!recent.children.length) recent.append(el("div", { className: "empty", text: "No security events yet." }));
}

async function loadData() {
  const client = sessionContext.client;
  const [accountResult, auditResult] = await Promise.all([
    client.from("profiles").select("id,role,full_name,email,student_number,active,must_change_password,created_at").order("full_name"),
    client.from("audit_logs").select("id,action,entity_type,entity_id,details,created_at,actor:profiles!audit_logs_actor_id_fkey(full_name)").order("created_at", { ascending: false }).limit(100)
  ]);
  if (accountResult.error) throw accountResult.error;
  if (auditResult.error) throw auditResult.error;
  accounts = accountResult.data || [];
  auditEvents = auditResult.data || [];
  renderStats(); renderAccounts(); renderAudit();
}

function updateRoleFields() {
  const student = $("#accountRole").value === "student";
  $("#accountStudentGroup").classList.toggle("hidden", !student);
  $("#accountEmailGroup").classList.toggle("hidden", student);
  $("#accountStudentNumber").required = student;
  $("#accountEmail").required = !student;
}

function renderCredentials(credentials) {
  const list = $("#credentialList"); list.replaceChildren();
  credentials.forEach(item => {
    const row = el("div", { className: "credential-row" });
    const heading = el("div", { className: "credential-heading" });
    heading.append(el("div", { className: "credential-mini-logo", attrs: { "aria-hidden": "true" } }), el("div", { text: "Jaen National High School · Private account credential" }));
    const person = el("div"); person.append(el("span", { text: `${item.role} account` }), el("strong", { text: item.fullName }));
    const login = el("div"); login.append(el("span", { text: item.role === "student" ? "Student ID / LRN" : "Email" }), el("strong", { text: item.login }));
    const secret = el("div");
    secret.append(el("span", { text: item.role === "student" ? "6-digit PIN" : "Temporary password" }), el("strong", { text: item.role === "student" ? item.studentPin : item.temporaryPassword }));
    const portalUrl = `${window.location.origin}/${item.role === "student" ? "student" : "teacher"}`;
    const instruction = el("div", { className: "credential-instruction", text: `Sign in at ${portalUrl}. Keep this slip private.${item.role === "teacher" ? " Change the temporary password at first login." : ""}` });
    row.append(heading, person, login, secret, instruction); list.append(row);
  });
  $("#credentialCard").classList.toggle("hidden", credentials.length === 0);
}

async function createUsers(users) {
  const results = [];
  for (let index = 0; index < users.length; index += 20) {
    const batch = users.slice(index, index + 20);
    try {
      const result = await callAdminApi({ action: "create_users", users: batch });
      results.push(...(result.results || []));
    } catch (error) {
      results.push(...batch.map(item => ({ status: "failed", role: item.role, fullName: item.fullName, error: `${error.message} Check the account list before retrying.` })));
    }
  }
  const successful = results.filter(item => item.status === "created");
  const failed = results.filter(item => item.status === "failed");
  if (successful.length) renderCredentials(successful);
  await loadData();
  if (failed.length) showToast(`${successful.length} created; ${failed.length} failed. ${failed[0].error}`, "error");
  else showToast(`${successful.length} account${successful.length === 1 ? "" : "s"} created.`);
  return { successful, failed };
}

function clearCredentials() {
  $("#credentialList").replaceChildren();
  $("#credentialCard").classList.add("hidden");
}

function printCredentials() {
  document.body.classList.add("print-credentials");
  window.print();
}

async function submitCreateAccount(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const role = $("#accountRole").value;
  const fullName = clean($("#accountFullName").value);
  const email = clean($("#accountEmail").value);
  const studentNumber = clean($("#accountStudentNumber").value);
  const errorNode = $("#createAccountError");
  errorNode.textContent = "";
  if (!fullName) { errorNode.textContent = "Enter the account holder’s full name."; return; }
  if (role === "teacher" && !email) { errorNode.textContent = "Enter the teacher’s school email."; return; }
  if (role === "student" && !studentNumber) { errorNode.textContent = "Enter the Student ID/LRN."; return; }
  button.disabled = true;
  try {
    const result = await createUsers([{ role, fullName, email: role === "teacher" ? email : "", studentNumber: role === "student" ? studentNumber : "" }]);
    if (result.successful.length) {
      form.reset();
      updateRoleFields();
    }
  } catch (error) {
    errorNode.textContent = error?.message || "The account could not be created.";
  } finally { button.disabled = false; }
}

async function handleAccountAction(button) {
  const account = accounts.find(item => item.id === button.dataset.id);
  if (!account) return;
  button.disabled = true;
  try {
    if (["reset", "reset-pin"].includes(button.dataset.action)) {
      if (!window.confirm(`Reset the ${account.role === "student" ? "PIN" : "password"} for ${account.full_name}?`)) return;
      const result = await callAdminApi({ action: button.dataset.action === "reset-pin" ? "reset_student_pin" : "reset_password", userId: account.id });
      renderCredentials([result.credential]);
      showToast(account.role === "student" ? "A new 6-digit PIN was generated." : "A new temporary password was generated.");
    } else if (button.dataset.action === "toggle") {
      const active = button.dataset.active === "true";
      if (!window.confirm(`${active ? "Reactivate" : "Deactivate"} ${account.full_name}?`)) return;
      await callAdminApi({ action: "set_active", userId: account.id, active });
      showToast(active ? "Account reactivated." : "Account deactivated.");
    }
    await loadData();
  } catch (error) { showToast(error?.message || "The account could not be updated.", "error"); }
  finally { button.disabled = false; }
}

function downloadTemplate() {
  if (typeof XLSX === "undefined") { showToast("Excel tools could not load.", "error"); return; }
  const rows = [
    ["Role", "Full Name", "Email", "Student ID"],
    ["teacher", "Maria Santos", "maria.santos@school.edu.ph", ""],
    ["student", "Juan Dela Cruz", "", "402-1187"]
  ];
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  worksheet["!cols"] = [{ wch: 12 }, { wch: 28 }, { wch: 34 }, { wch: 18 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Accounts");
  XLSX.writeFile(workbook, "jnhs-account-import-template.xlsx", { compression: true });
}

function normalizeHeader(value) { return normalize(value).replace(/[^a-z0-9]/g, ""); }

async function parseAccountWorkbook(file) {
  pendingImport = [];
  $("#accountImportError").textContent = "";
  if (!file) return;
  if (file.name.split(".").pop().toLowerCase() !== "xlsx") { $("#accountImportError").textContent = "Choose an .xlsx workbook."; return; }
  if (file.size > 5 * 1024 * 1024) { $("#accountImportError").textContent = "The workbook is larger than 5 MB."; return; }
  try {
    if (typeof XLSX === "undefined") throw new Error("Excel tools could not load.");
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", raw: false });
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: "", raw: false });
    if (rows.length < 2) throw new Error("The workbook does not contain account rows.");
    const headers = rows[0].map(normalizeHeader);
    const index = aliases => headers.findIndex(header => aliases.includes(header));
    const map = { role: index(["role", "accountrole"]), fullName: index(["fullname", "name"]), email: index(["email", "schoolemail"]), studentNumber: index(["studentid", "studentnumber", "lrn"]) };
    if (map.role < 0 || map.fullName < 0) throw new Error("Role and Full Name columns are required.");
    const seen = new Set();
    pendingImport = rows.slice(1).map((row, offset) => {
      const role = normalize(row[map.role]);
      const fullName = clean(row[map.fullName]);
      const email = map.email >= 0 ? clean(row[map.email]) : "";
      const studentNumber = map.studentNumber >= 0 ? clean(row[map.studentNumber]) : "";
      const errors = [];
      if (!["teacher", "student"].includes(role)) errors.push("Role must be teacher or student");
      if (!fullName) errors.push("Full Name is required");
      if (role === "teacher" && !email) errors.push("Teacher email is required");
      if (role === "student" && !studentNumber) errors.push("Student ID is required");
      const key = role === "teacher" ? normalize(email) : normalize(studentNumber);
      if (key && seen.has(`${role}:${key}`)) errors.push("Duplicate login in workbook");
      if (key) seen.add(`${role}:${key}`);
      return { rowNumber: offset + 2, role, fullName, email, studentNumber, errors };
    }).filter(item => item.fullName || item.email || item.studentNumber);
    if (pendingImport.length > 500) throw new Error("Import up to 500 accounts per workbook.");
    renderImportPreview();
  } catch (error) { $("#accountImportError").textContent = error?.message || "The workbook could not be read."; }
}

function renderImportPreview() {
  const body = $("#accountImportBody"); body.replaceChildren();
  pendingImport.forEach(item => {
    const row = el("tr");
    row.append(
      setCellLabel(el("td", { text: String(item.rowNumber) }), "Row"),
      setCellLabel(el("td", { text: item.role || "—" }), "Role"),
      setCellLabel(el("td", { text: item.fullName || "—" }), "Name"),
      setCellLabel(el("td", { text: item.role === "student" ? item.studentNumber : item.email }), "Login"),
      setCellLabel(el("td", { text: item.errors.length ? item.errors.join("; ") : "Ready" }), "Validation")
    );
    body.append(row);
  });
  const valid = pendingImport.filter(item => item.errors.length === 0).length;
  $("#accountImportPreview").classList.toggle("hidden", pendingImport.length === 0);
  $("#confirmAccountImport").disabled = valid === 0;
}

function resetImport() {
  pendingImport = [];
  $("#accountImportFile").value = "";
  $("#accountImportPreview").classList.add("hidden");
  $("#accountImportBody").replaceChildren();
  $("#accountImportError").textContent = "";
}

async function confirmImport() {
  const valid = pendingImport.filter(item => item.errors.length === 0).map(({ rowNumber, errors, ...item }) => item);
  if (!valid.length) return;
  const button = $("#confirmAccountImport"); button.disabled = true;
  try {
    const result = await createUsers(valid);
    if (!result.failed.length) resetImport();
  } catch (error) { showToast(error?.message || "Accounts could not be imported.", "error"); }
  finally { button.disabled = false; }
}

async function openApp(context) {
  sessionContext = context;
  await enforcePasswordChange(context.profile);
  $("#adminName").textContent = context.profile.full_name;
  $("#adminAuth").classList.add("hidden");
  $("#adminApp").classList.remove("hidden");
  await loadData();
}

async function initialize() {
  $$(".nav-btn").forEach(button => button.addEventListener("click", () => switchView(button.dataset.view)));
  $$('[data-go]').forEach(button => button.addEventListener("click", () => switchView(button.dataset.go)));
  $("#accountRole").addEventListener("change", updateRoleFields);
  $("#createAccountForm").addEventListener("submit", submitCreateAccount);
  $("#accountSearch").addEventListener("input", renderAccounts);
  $("#accountsBody").addEventListener("click", event => { const button = event.target.closest("button[data-action]"); if (button) handleAccountAction(button); });
  $("#adminLogout").addEventListener("click", () => signOut("/admin"));
  $("#printCredentials").addEventListener("click", printCredentials);
  $("#clearCredentials").addEventListener("click", clearCredentials);
  window.addEventListener("afterprint", () => document.body.classList.remove("print-credentials"));
  $("#downloadAccountTemplate").addEventListener("click", downloadTemplate);
  $("#accountImportFile").addEventListener("change", event => parseAccountWorkbook(event.target.files[0]));
  $("#cancelAccountImport").addEventListener("click", resetImport);
  $("#confirmAccountImport").addEventListener("click", confirmImport);
  ["dragenter", "dragover"].forEach(type => $("#accountDropZone").addEventListener(type, event => { event.preventDefault(); $("#accountDropZone").classList.add("drag"); }));
  ["dragleave", "drop"].forEach(type => $("#accountDropZone").addEventListener(type, event => { event.preventDefault(); $("#accountDropZone").classList.remove("drag"); }));
  $("#accountDropZone").addEventListener("drop", event => parseAccountWorkbook(event.dataTransfer.files[0]));
  $("#adminLoginForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.submitter; button.disabled = true; $("#adminLoginError").textContent = "";
    try { await openApp(await signInWithRole(clean($("#adminEmail").value), $("#adminPassword").value, "admin")); }
    catch (error) { $("#adminLoginError").textContent = error?.message || "Sign-in failed."; }
    finally { button.disabled = false; }
  });
  updateRoleFields();
  try { const restored = await restoreRole("admin"); if (restored) await openApp(restored); }
  catch (error) { $("#adminLoginError").textContent = error?.message || "The portal could not connect."; }
}

initialize();
