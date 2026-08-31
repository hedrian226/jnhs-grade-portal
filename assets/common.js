import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/+esm";

let clientPromise;
let toastTimer;

export const $ = (selector, scope = document) => scope.querySelector(selector);
export const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
export const clean = value => String(value ?? "").trim();
export const normalize = value => clean(value).toLocaleLowerCase();
export const quarterLabel = quarter => ["", "First Quarter", "Second Quarter", "Third Quarter", "Fourth Quarter"][Number(quarter)] || `Quarter ${quarter}`;
export const formatGrade = value => Number.isInteger(Number(value)) ? String(Number(value)) : Number(value).toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
export const formatDate = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric" }).format(date);
};

export function el(tag, options = {}) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.attrs) Object.entries(options.attrs).forEach(([name, value]) => node.setAttribute(name, value));
  return node;
}

export function setOptions(select, items, { value = item => item.id, label = item => item.name, placeholder = "Select an option", selected = "" } = {}) {
  select.replaceChildren();
  select.append(el("option", { text: placeholder, attrs: { value: "" } }));
  items.forEach(item => select.append(el("option", { text: label(item), attrs: { value: String(value(item)) } })));
  if (Array.from(select.options).some(option => option.value === String(selected))) select.value = String(selected);
}

export function showToast(message, type = "success") {
  const toast = $("#toast");
  if (!toast) return;
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle("error", type === "error");
  toast.classList.add("show");
  toastTimer = setTimeout(() => toast.classList.remove("show"), 4200);
}

export function openDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

export function closeDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

export async function getSupabase() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const response = await fetch("/api/config", { cache: "no-store", headers: { Accept: "application/json" } });
      const config = await response.json().catch(() => ({}));
      if (!response.ok || !config.url || !config.anonKey) {
        throw new Error(config.error || "Supabase is not configured. Add the required Vercel environment variables.");
      }
      return createClient(config.url, config.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
    })();
  }
  return clientPromise;
}

async function getProfile(client, userId) {
  const { data, error } = await client.from("profiles")
    .select("id, role, full_name, email, student_number, active, must_change_password, created_at")
    .eq("id", userId)
    .single();
  if (error) throw new Error("Your account profile could not be loaded.");
  return data;
}

function validateRole(profile, expectedRole) {
  if (!profile.active) throw new Error("This account has been deactivated. Please contact the school administrator.");
  if (profile.role !== expectedRole) throw new Error(`This account does not have ${expectedRole} access.`);
}

export async function signInWithRole(email, password, expectedRole) {
  const client = await getSupabase();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) throw new Error("The login details are incorrect.");
  try {
    const profile = await getProfile(client, data.user.id);
    validateRole(profile, expectedRole);
    return { client, user: data.user, profile };
  } catch (error) {
    await client.auth.signOut();
    throw error;
  }
}

export async function signInStudentWithPin(studentNumber, pin) {
  const response = await fetch("/api/student-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ studentNumber: clean(studentNumber), pin: clean(pin) })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.tokenHash) throw new Error(result.error || "The Student ID/LRN or PIN is incorrect.");
  const client = await getSupabase();
  const { data, error } = await client.auth.verifyOtp({ token_hash: result.tokenHash, type: "magiclink" });
  if (error || !data.user) throw new Error("A secure student session could not be created.");
  try {
    const profile = await getProfile(client, data.user.id);
    validateRole(profile, "student");
    return { client, user: data.user, profile };
  } catch (error) {
    await client.auth.signOut();
    throw error;
  }
}

export async function restoreRole(expectedRole) {
  const client = await getSupabase();
  const { data: { session }, error } = await client.auth.getSession();
  if (error || !session?.user) return null;
  try {
    const profile = await getProfile(client, session.user.id);
    validateRole(profile, expectedRole);
    return { client, user: session.user, profile };
  } catch (error) {
    await client.auth.signOut();
    return null;
  }
}

export async function signOut(redirect = "/") {
  try {
    const client = await getSupabase();
    await client.auth.signOut();
  } finally {
    window.location.href = redirect;
  }
}

export async function callAdminApi(payload) {
  const client = await getSupabase();
  const { data: { session } } = await client.auth.getSession();
  if (!session?.access_token) throw new Error("Your session expired. Sign in again.");
  const response = await fetch("/api/admin/users", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "The administrator request failed.");
  return result;
}

export async function callTeacherApi(payload) {
  const client = await getSupabase();
  const { data: { session } } = await client.auth.getSession();
  if (!session?.access_token) throw new Error("Your session expired. Sign in again.");
  const response = await fetch("/api/teacher/students", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "The teacher request failed.");
  return result;
}

export async function enforcePasswordChange(profile) {
  if (!profile?.must_change_password) return;
  const dialog = $("#passwordChangeDialog");
  const form = $("#passwordChangeForm");
  const errorNode = $("#passwordChangeError");
  if (!dialog || !form) throw new Error("The password-change form is unavailable.");
  openDialog(dialog);
  await new Promise(resolve => {
    const handler = async event => {
      event.preventDefault();
      const password = $("#newPassword").value;
      const confirmPassword = $("#confirmNewPassword").value;
      if (password.length < 10) { errorNode.textContent = "Use at least 10 characters."; return; }
      if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) { errorNode.textContent = "Include uppercase, lowercase and a number."; return; }
      if (password !== confirmPassword) { errorNode.textContent = "The passwords do not match."; return; }
      const submit = form.querySelector("button[type='submit']");
      submit.disabled = true;
      errorNode.textContent = "";
      try {
        const client = await getSupabase();
        const { error: authError } = await client.auth.updateUser({ password });
        if (authError) throw authError;
        const { error: profileError } = await client.rpc("complete_password_change");
        if (profileError) throw profileError;
        form.removeEventListener("submit", handler);
        closeDialog(dialog);
        showToast("Password updated successfully.");
        resolve();
      } catch (error) {
        errorNode.textContent = error?.message || "The password could not be updated.";
        submit.disabled = false;
      }
    };
    form.addEventListener("submit", handler);
    dialog.addEventListener("cancel", event => event.preventDefault(), { once: true });
  });
}

export function bindDialogClosers() {
  $$('[data-close-dialog]').forEach(button => button.addEventListener("click", () => closeDialog($(`#${button.dataset.closeDialog}`))));
}

export function setCellLabel(cell, label) {
  cell.dataset.label = label;
  return cell;
}
