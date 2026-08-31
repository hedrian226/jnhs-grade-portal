import crypto from "node:crypto";

const FORBIDDEN_PINS = new Set(["000000", "111111", "222222", "333333", "444444", "555555", "666666", "777777", "888888", "999999", "123456", "654321", "121212", "112233"]);

function clean(value) { return String(value ?? "").trim(); }
function normalize(value) { return clean(value).toLocaleLowerCase(); }

export function studentAuthEmail(studentNumber) {
  const normalized = normalize(studentNumber);
  if (!normalized) return "";
  const token = crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 40);
  return `student.${token}@students.jnhs.local`;
}

export function studentAccessHash(studentNumber, pin, secret) {
  return crypto.createHmac("sha256", secret).update(`${normalize(studentNumber)}|${clean(pin)}`).digest("hex");
}

export function secureHashEqual(left, right) {
  try {
    const first = Buffer.from(left || "", "hex");
    const second = Buffer.from(right || "", "hex");
    return first.length === second.length && first.length > 0 && crypto.timingSafeEqual(first, second);
  } catch {
    return false;
  }
}

export function generateStudentPin() {
  let pin;
  do { pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0"); }
  while (FORBIDDEN_PINS.has(pin));
  return pin;
}
