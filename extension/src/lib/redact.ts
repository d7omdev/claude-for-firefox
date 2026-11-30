const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]*/g;
const SCHEME = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const SECRET_PAIR = /((?:password|passwd|secret|token|api[_-]?key|session|authorization|auth|code|otp)["']?\s*[:=]\s*["']?)[^"'\s&,}]+/gi;

// Best effort: console text can still hold sensitive data this does not recognise.
export function redact(text: string): string {
  return text.replace(JWT, "[redacted]").replace(SCHEME, "$1 [redacted]").replace(SECRET_PAIR, "$1[redacted]");
}
