import { hash, verify } from '@node-rs/argon2';

/**
 * Everything that turns a secret into what the database stores, and what
 * checks it. The library's defaults are used throughout: Argon2id (v19) with
 * the OWASP memory and time parameters, verified to start with `$argon2id$`
 * by the module's tests, so a future default change cannot pass unnoticed.
 * The seed and the tests hash through the same functions, so a stored hash
 * always verifies here.
 */

export async function hashPin(pin: string): Promise<string> {
  return hash(pin);
}

export async function verifyPin(
  pinHash: string,
  pin: string,
): Promise<boolean> {
  return verify(pinHash, pin);
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password);
}

export async function verifyPassword(
  passwordHash: string,
  password: string,
): Promise<boolean> {
  return verify(passwordHash, password);
}
