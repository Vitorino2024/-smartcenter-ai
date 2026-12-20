/** SmartCenter AI transactional email adapter (Resend).
 * Required Worker secrets/vars:
 *   RESEND_API_KEY (Secret)
 *   EMAIL_FROM (verified sender, e.g. SmartCenter <no-reply@smartcenter.it>)
 *   APP_PUBLIC_URL (trusted HTTPS application origin)
 * This module does not send anything unless explicitly called by an auth flow.
 */
const RESEND_ENDPOINT = "https://api.resend.com/emails";

const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[ch]));

function getConfig(env) {
  if (!env?.RESEND_API_KEY) throw new Error("EMAIL_PROVIDER_NOT_CONFIGURED");
  if (!env?.EMAIL_FROM) throw new Error("EMAIL_SENDER_NOT_CONFIGURED");
  if (!env?.APP_PUBLIC_URL) throw new Error("APP_PUBLIC_URL_NOT_CONFIGURED");
  let url;
  try { url = new URL(env.APP_PUBLIC_URL); } catch { throw new Error("APP_PUBLIC_URL_INVALID"); }
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("APP_PUBLIC_URL_INVALID");
  return { apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM, baseUrl: url.origin };
}

async function send(env, { to, subject, html, text }, fetchImpl = fetch) {
  const config = getConfig(env);
  if (typeof to !== "string" || to.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))
    throw new Error("EMAIL_RECIPIENT_INVALID");
  const response = await fetchImpl(RESEND_ENDPOINT, {
    method: "POST",
    headers: {
      "authorization": `Bearer ${config.apiKey}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({ from: config.from, to: [to], subject, html, text })
  });
  if (!response.ok) {
    // Do not expose provider response bodies, API keys, or recipient data in thrown errors.
    throw new Error(`EMAIL_PROVIDER_REQUEST_FAILED_${response.status}`);
  }
  const result = await response.json().catch(() => ({}));
  return { ok: true, id: typeof result.id === "string" ? result.id : null };
}

export async function sendVerificationEmail(env, { to, token }, fetchImpl) {
  if (typeof token !== "string" || token.length < 32 || token.length > 512)
    throw new Error("VERIFICATION_TOKEN_INVALID");
  const { baseUrl } = getConfig(env);
  const link = new URL("/verify-email", baseUrl);
  link.searchParams.set("token", token);
  const safeLink = escapeHtml(link.toString());
  return send(env, {
    to,
    subject: "Confirme seu e-mail — SmartCenter AI",
    html: `<p>Olá!</p><p>Confirme seu endereço de e-mail para ativar sua conta SmartCenter AI:</p><p><a href="${safeLink}">Confirmar meu e-mail</a></p><p>Se você não criou esta conta, ignore esta mensagem.</p>`,
    text: `Confirme seu e-mail no SmartCenter AI: ${link.toString()}\nSe você não criou esta conta, ignore esta mensagem.`
  }, fetchImpl);
}

export async function sendPasswordResetEmail(env, { to, token }, fetchImpl) {
  if (typeof token !== "string" || token.length < 32 || token.length > 512)
    throw new Error("RESET_TOKEN_INVALID");
  const { baseUrl } = getConfig(env);
  const link = new URL("/reset-password", baseUrl);
  link.searchParams.set("token", token);
  const safeLink = escapeHtml(link.toString());
  return send(env, {
    to,
    subject: "Redefinição de senha — SmartCenter AI",
    html: `<p>Recebemos um pedido para redefinir a senha da sua conta SmartCenter AI.</p><p><a href="${safeLink}">Redefinir minha senha</a></p><p>Se você não solicitou esta alteração, ignore esta mensagem. O link é temporário e de uso único.</p>`,
    text: `Redefina sua senha do SmartCenter AI: ${link.toString()}\nSe você não solicitou esta alteração, ignore esta mensagem.`
  }, fetchImpl);
}
