/**
 * Progressive lockout, shared by the account lock (password sign-in) and the
 * device lock (PIN sign-in, decision P5): the 5th wrong attempt locks for 30
 * seconds, and every later failure doubles the previous length, up to 15
 * minutes. The counter only resets on a successful sign-in, so an attacker
 * who waits out a short lock meets a longer one.
 */

export const LOCK_THRESHOLD = 5;
export const FIRST_LOCK_SECONDS = 30;
export const MAX_LOCK_SECONDS = 900;

/**
 * Lock length the nth attempt earns, or `undefined` while the count is under
 * the threshold. `attempt` is the count including the failing one.
 */
export function lockSecondsForAttempt(attempt: number): number | undefined {
  if (attempt < LOCK_THRESHOLD) {
    return undefined;
  }
  return Math.min(
    FIRST_LOCK_SECONDS * 2 ** (attempt - LOCK_THRESHOLD),
    MAX_LOCK_SECONDS,
  );
}

/** The seconds until a `lockedUntil` stamp passes, at least one second. */
export function secondsRemaining(
  lockedUntil: Date,
  now: Date = new Date(),
): number {
  return Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000));
}
