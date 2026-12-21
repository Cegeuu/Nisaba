// Application-level envelope encryption for sensitive fields and stored files.
// Each value gets its own random AES-256-GCM data key, which is wrapped with the
// master key. The "purpose" (e.g. "client.email") is bound as associated data,
// so an encrypted value copied into another column fails to decrypt.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./env.server";

const VERSION = 1;

function seal(key: Buffer, plain: Buffer, aad: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]); // 12 + 16 + n
}

function open(key: Buffer, sealed: Buffer, aad: Buffer) {
  const iv = sealed.subarray(0, 12);
  const tag = sealed.subarray(12, 28);
  const ct = sealed.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export function encryptBytes(plain: Buffer, purpose: string, masterKey = env().masterKey): Buffer {
  const aad = Buffer.from(`nisaba:v${VERSION}:${purpose}`);
  const dataKey = randomBytes(32);
  const wrappedKey = seal(masterKey, dataKey, aad); // 60 bytes
  const body = seal(dataKey, plain, aad);
  return Buffer.concat([Buffer.from([VERSION]), wrappedKey, body]);
}

export function decryptBytes(blob: Buffer, purpose: string, masterKey = env().masterKey): Buffer {
  if (blob[0] !== VERSION) throw new Error("unknown encryption version");
  const aad = Buffer.from(`nisaba:v${VERSION}:${purpose}`);
  const dataKey = open(masterKey, blob.subarray(1, 61), aad);
  return open(dataKey, blob.subarray(61), aad);
}

export function encryptField(value: string, purpose: string): string {
  return encryptBytes(Buffer.from(value, "utf8"), purpose).toString("base64");
}

export function decryptField(value: string, purpose: string): string {
  return decryptBytes(Buffer.from(value, "base64"), purpose).toString("utf8");
}

export function encryptOptional(value: string | null | undefined, purpose: string): string | null {
  return value ? encryptField(value, purpose) : null;
}

export function decryptOptional(value: string | null | undefined, purpose: string): string | null {
  return value ? decryptField(value, purpose) : null;
}

export function sha256(data: Buffer | string): Buffer {
  return createHash("sha256").update(data).digest();
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
