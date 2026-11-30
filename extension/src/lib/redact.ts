// Every quantifier is bounded and the input is cut first, so a hostile page can't make these patterns run for long.
export const REDACT_MAX_INPUT = 8000;

const JWT = /eyJ[\w-]{1,4096}\.[\w-]{1,4096}\.[\w-]{0,4096}/g;
const SCHEME = /\b(Bearer|Basic)\s{1,20}[A-Za-z0-9._~+/=-]{1,4096}/gi;
const SECRET_PAIR = /((?:password|passwd|secret|token|api[_-]?key|session|authorization|auth|code|otp)["']?\s{0,20}[:=]\s{0,20}["']?)[^"'\s&,}]{1,4096}/gi;

// Best effort: console text can still hold sensitive data this does not recognise.
export function redact(text: string): string {
  const input = text.length > REDACT_MAX_INPUT ? text.slice(0, REDACT_MAX_INPUT) : text;
  return input.replace(JWT, "[redacted]").replace(SCHEME, "$1 [redacted]").replace(SECRET_PAIR, "$1[redacted]");
}
