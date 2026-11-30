import test from "node:test";
import assert from "node:assert";
import { redact } from "../src/lib/redact";

test("key/value secrets keep the key and hide the value", () => {
  assert.strictEqual(redact('{"token":"abc123","n":3}'), '{"token":"[redacted]","n":3}');
  assert.strictEqual(redact("password=hunter2&next=/home"), "password=[redacted]&next=/home");
  assert.strictEqual(redact("api_key: sk-live-1"), "api_key: [redacted]");
  assert.strictEqual(redact("x_session = 9f8e"), "x_session = [redacted]");
});

test("bearer, basic and JWT values are hidden", () => {
  assert.strictEqual(redact("Authorization: Bearer abc.def-123"), "Authorization: [redacted] [redacted]");
  assert.strictEqual(redact("got Bearer abc.def-123"), "got Bearer [redacted]");
  assert.strictEqual(redact("sent Basic dXNlcjpwYXNz ok"), "sent Basic [redacted] ok");
  assert.strictEqual(redact("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_1 end"), "jwt [redacted] end");
});

test("ordinary text is left alone", () => {
  assert.strictEqual(redact("Loaded 3 items from /api/items"), "Loaded 3 items from /api/items");
  assert.strictEqual(redact("author: Ada"), "author: Ada");
});
