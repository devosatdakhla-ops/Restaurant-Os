/**
 * Requests the login routes accept per IP within the window (plan §5.3). The
 * number is a backstop around the precise locks: the device lock stops PIN
 * guessing after five tries, and the account lock does the same for
 * passwords, so this only bounds the traffic of an address that keeps
 * starting over. Its value is also what the tests are written against.
 */
export const LOGIN_ATTEMPTS_PER_WINDOW = 20;
export const LOGIN_WINDOW_MS = 60_000;
