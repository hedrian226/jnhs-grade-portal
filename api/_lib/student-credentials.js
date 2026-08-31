import crypto from "node:crypto";

const FORBIDDEN_PINS = new Set(["000000", "111111", "222222", "333333", "444444", "555555", "666666", "777777", "888888", "999999", "123456", "654321", "121212", "112233"]);

function clean(value) { return String(value ?? "").trim(); }
function normalize(value) { return clean(value).toLocaleLowerCase(); }

function pinEncryptionKey(secret) {
  const value = clean(secret);
  if (value.length < 32) throw new Error("Student PIN security secret must contain at least 32 characters.");
  return crypto.createHash("sha256").update(`jnhs-pin-encryption-v1|${value}`).digest();
}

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

export function encryptStudentPin(pin, secret) {
  const value = clean(pin);
  if (!/^\d{6}$/.test(value)) throw new Error("A student PIN must contain exactly six digits.");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", pinEncryptionKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptStudentPin(payload, secret) {
  const parts = clean(payload).split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("The stored student PIN cannot be decrypted.");
  const iv = Buffer.from(parts[1], "base64url");
  const tag = Buffer.from(parts[2], "base64url");
  const encrypted = Buffer.from(parts[3], "base64url");
  if (iv.length !== 12 || tag.length !== 16 || encrypted.length === 0) throw new Error("The stored student PIN is invalid.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", pinEncryptionKey(secret), iv);
  decipher.setAuthTag(tag);
  const value = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  if (!/^\d{6}$/.test(value)) throw new Error("The stored student PIN is invalid.");
  return value;
}

export function generateStudentPin() {
  let pin;
  do { pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0"); }
  while (FORBIDDEN_PINS.has(pin));
  return pin;
}
