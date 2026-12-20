import assert from "node:assert/strict";
import { sendVerificationEmail, sendPasswordResetEmail } from "../cloudflare/email-service.js";

const env = {
  RESEND_API_KEY: "test-secret",
  EMAIL_FROM: "SmartCenter <no-reply@example.com>",
  APP_PUBLIC_URL: "https://smartcenter.example"
};
const token = "x".repeat(48);
let captured;
const fakeFetch = async (url, init) => {
  captured = { url, init, body: JSON.parse(init.body) };
  return { ok: true, json: async () => ({ id: "email_test_123" }) };
};

const verify = await sendVerificationEmail(env, { to: "user@example.com", token }, fakeFetch);
assert.equal(verify.ok, true);
assert.equal(captured.url, "https://api.resend.com/emails");
assert.equal(captured.init.headers.authorization, "Bearer test-secret");
assert.equal(captured.body.to[0], "user@example.com");
assert.equal(captured.body.subject, "Confirme seu e-mail — SmartCenter AI");
assert.match(captured.body.text, /verify-email\?token=/);

const reset = await sendPasswordResetEmail(env, { to: "user@example.com", token }, fakeFetch);
assert.equal(reset.ok, true);
assert.match(captured.body.text, /reset-password\?token=/);

await assert.rejects(() => sendVerificationEmail({ ...env, RESEND_API_KEY: "" }, { to: "user@example.com", token }, fakeFetch), /EMAIL_PROVIDER_NOT_CONFIGURED/);
await assert.rejects(() => sendVerificationEmail(env, { to: "not-an-email", token }, fakeFetch), /EMAIL_RECIPIENT_INVALID/);
await assert.rejects(() => sendPasswordResetEmail(env, { to: "user@example.com", token: "short" }, fakeFetch), /RESET_TOKEN_INVALID/);
await assert.rejects(() => sendVerificationEmail({ ...env, APP_PUBLIC_URL: "http://insecure.example" }, { to: "user@example.com", token }, fakeFetch), /APP_PUBLIC_URL_INVALID/);

const failedFetch = async () => ({ ok: false, status: 401, json: async () => ({ message: "do not leak" }) });
await assert.rejects(() => sendVerificationEmail(env, { to: "user@example.com", token }, failedFetch), /EMAIL_PROVIDER_REQUEST_FAILED_401/);
console.log("PASS: Resend adapter configuration, verification/reset templates, validation and provider failure handling.");
