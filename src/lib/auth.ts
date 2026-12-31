import crypto from "node:crypto";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "ladsbet_session";

export interface SessionPayload {
  playerId: number;
  playerName: string;
  isAdmin: boolean;
  version: number;
  exp: number;
}

const WEAK_PINS = new Set([
  "123456",
  "654321",
  "012345",
  "543210",
  "111111",
  "222222",
  "333333",
  "444444",
  "555555",
  "666666",
  "777777",
  "888888",
  "999999",
  "000000",
  "121212",
  "123123",
  "112233",
  "696969",
  "102030",
]);

export function isStrongPin(pin: string): boolean {
  if (!/^\d{6}$/.test(pin)) return false;
  if (WEAK_PINS.has(pin)) return false;
  const uniqueDigits = new Set(pin.split(""));
  if (uniqueDigits.size < 4) return false;
  // Reject 4+ sequential ascending or descending digits
  let asc = 1;
  let desc = 1;
  for (let i = 1; i < pin.length; i++) {
    const diff = Number(pin[i]) - Number(pin[i - 1]);
    asc = diff === 1 ? asc + 1 : 1;
    desc = diff === -1 ? desc + 1 : 1;
    if (asc >= 4 || desc >= 4) return false;
  }
  // Reject year-like prefixes
  if (pin.startsWith("19") || pin.startsWith("20")) return false;
  return true;
}

export function generateSecurePin(): string {
  for (let attempt = 0; attempt < 200; attempt++) {
    const candidate = String(crypto.randomInt(100000, 1000000));
    if (isStrongPin(candidate)) {
      return candidate;
    }
  }
  return String(crypto.randomInt(300000, 999999));
}

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(pin, salt, 32).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export async function verifyPin(pin: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  const derived = await new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(pin, salt, 32, (err, key) => (err ? reject(err) : resolve(key))),
  );
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signToken(data: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

export function createSessionToken(
  payload: Omit<SessionPayload, "exp">,
  secret: string,
  ttlDays = 30,
): string {
  const full: SessionPayload = {
    ...payload,
    exp: Date.now() + ttlDays * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const sig = signToken(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string, secret: string): SessionPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = signToken(encoded, secret);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionPayload;
    if (!parsed || typeof parsed.playerId !== "number" || typeof parsed.exp !== "number") {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function getSessionFromCookies(secret: string): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token, secret);
}
