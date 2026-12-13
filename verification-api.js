const { createHmac, randomBytes, randomInt, timingSafeEqual } = require("node:crypto");

const CODE_TTL_MS = 5 * 60 * 1000;
const PHONE_COOLDOWN_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

class ApiError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

function normalizePhone(value) {
  if (typeof value !== "string") return null;
  const phone = value.trim().replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone.slice(1) : null;
}

function takeRateLimit(limits, key, now, maxRequests, windowMs) {
  if (limits.size > 2000) {
    for (const [storedKey, entry] of limits) {
      if (now - entry.startedAt >= windowMs) limits.delete(storedKey);
    }
  }

  const previous = limits.get(key);
  if (!previous || now - previous.startedAt >= windowMs) {
    limits.set(key, { startedAt: now, count: 1 });
    return 0;
  }
  if (previous.count >= maxRequests) {
    return Math.max(1, Math.ceil((windowMs - (now - previous.startedAt)) / 1000));
  }
  previous.count += 1;
  return 0;
}

function getWhatsAppConfig(env) {
  const config = {
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    templateName: env.WHATSAPP_TEMPLATE_NAME || "verification_code",
    templateLanguage: env.WHATSAPP_TEMPLATE_LANGUAGE || "fr",
    graphApiVersion: env.WHATSAPP_GRAPH_API_VERSION || "v27.0",
    otpSecret: env.OTP_SECRET
  };
  if (!config.accessToken || !config.phoneNumberId || !config.otpSecret) {
    throw new ApiError(503, "L'envoi WhatsApp n'est pas encore configuré sur le serveur.");
  }
  if (!/^\d+$/.test(config.phoneNumberId) ||
      !/^[a-z0-9_]{1,512}$/.test(config.templateName) ||
      !/^[a-z]{2}(?:_[A-Z]{2})?$/.test(config.templateLanguage) ||
      !/^v\d+\.\d+$/.test(config.graphApiVersion) ||
      config.otpSecret.length < 32) {
    throw new ApiError(503, "La configuration du service WhatsApp est invalide.");
  }
  return config;
}

function createVerificationApi({ env = process.env, fetchImpl = globalThis.fetch, logger = console } = {}) {
  const lastPhoneRequests = new Map();
  const phoneSendLimits = new Map();
  const ipSendLimits = new Map();
  const phoneVerifyLimits = new Map();
  const ipVerifyLimits = new Map();

  async function sendCode(body, ip) {
    const phone = normalizePhone(body?.phone);
    if (!phone) {
      throw new ApiError(400, "Entrez un numéro WhatsApp au format international, par exemple +22670123456.");
    }

    const config = getWhatsAppConfig(env);
    const now = Date.now();
    if (lastPhoneRequests.size > 2000) {
      for (const [storedPhone, requestedAt] of lastPhoneRequests) {
        if (now - requestedAt >= PHONE_COOLDOWN_MS) lastPhoneRequests.delete(storedPhone);
      }
    }
    const lastRequest = lastPhoneRequests.get(phone);
    if (lastRequest && now - lastRequest < PHONE_COOLDOWN_MS) {
      throw new ApiError(429, "Veuillez attendre une minute avant de demander un autre code.");
    }

    const phoneRetry = takeRateLimit(phoneSendLimits, phone, now, 5, HOUR_MS);
    const ipRetry = takeRateLimit(ipSendLimits, ip, now, 20, HOUR_MS);
    if (phoneRetry || ipRetry) {
      throw new ApiError(429, "Trop de demandes. Veuillez réessayer plus tard.", {
        "Retry-After": String(Math.max(phoneRetry, ipRetry))
      });
    }
    lastPhoneRequests.set(phone, now);

    const code = String(randomInt(100000, 1000000));
    const message = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: phone,
      type: "template",
      template: {
        name: config.templateName,
        language: { code: config.templateLanguage },
        components: [
          { type: "body", parameters: [{ type: "text", text: code }] },
          {
            type: "button",
            sub_type: "url",
            index: "0",
            parameters: [{ type: "text", text: code }]
          }
        ]
      }
    };

    let apiResponse;
    try {
      apiResponse = await fetchImpl(
        `https://graph.facebook.com/${config.graphApiVersion}/${config.phoneNumberId}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.accessToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(message),
          signal: AbortSignal.timeout(15000)
        }
      );
    } catch (error) {
      logger.error("La requête vers WhatsApp Cloud API a échoué.", error);
      throw new ApiError(502, "Le service WhatsApp est temporairement indisponible. Réessayez plus tard.");
    }

    let apiResult;
    try {
      apiResult = await apiResponse.json();
    } catch {
      apiResult = null;
    }
    if (!apiResponse.ok || !Array.isArray(apiResult?.messages) || !apiResult.messages.length) {
      logger.error("WhatsApp Cloud API a refusé l'envoi.", {
        status: apiResponse.status,
        errorCode: apiResult?.error?.code,
        errorType: apiResult?.error?.type
      });
      throw new ApiError(502, "WhatsApp n'a pas accepté l'envoi. Vérifiez le numéro et le modèle d'authentification.");
    }

    const expiresAt = Date.now() + CODE_TTL_MS;
    const codeDigest = createHmac("sha256", config.otpSecret)
      .update(`otp:${phone}:${code}`)
      .digest("hex");
    const payload = Buffer.from(JSON.stringify({
      phone,
      expiresAt,
      codeDigest,
      nonce: randomBytes(16).toString("hex")
    })).toString("base64url");
    const signature = createHmac("sha256", config.otpSecret)
      .update(`ticket:${payload}`)
      .digest("base64url");
    return { sent: true, ticket: `${payload}.${signature}` };
  }

  function verifyCode(body, ip) {
    const phone = normalizePhone(body?.phone);
    const code = typeof body?.code === "string" ? body.code : "";
    const ticket = typeof body?.ticket === "string" ? body.ticket : "";
    if (!phone || !/^\d{6}$/.test(code) || ticket.length > 2048) {
      throw new ApiError(400, "Le numéro ou le code est invalide.");
    }

    const secret = env.OTP_SECRET;
    if (!secret || secret.length < 32) {
      throw new ApiError(503, "La configuration du service WhatsApp est invalide.");
    }

    const phoneRetry = takeRateLimit(phoneVerifyLimits, phone, Date.now(), 10, 15 * 60 * 1000);
    const ipRetry = takeRateLimit(ipVerifyLimits, ip, Date.now(), 30, 15 * 60 * 1000);
    if (phoneRetry || ipRetry) {
      throw new ApiError(429, "Trop de tentatives. Veuillez réessayer plus tard.", {
        "Retry-After": String(Math.max(phoneRetry, ipRetry))
      });
    }

    const [payload, signature, ...extra] = ticket.split(".");
    if (extra.length || !payload || !/^[A-Za-z0-9_-]{43}$/.test(signature || "")) {
      throw new ApiError(400, "Le code est invalide ou expiré. Demandez un nouveau code.");
    }

    const expectedSignature = createHmac("sha256", secret).update(`ticket:${payload}`).digest();
    const submittedSignature = Buffer.from(signature, "base64url");
    if (submittedSignature.length !== expectedSignature.length ||
        !timingSafeEqual(expectedSignature, submittedSignature)) {
      throw new ApiError(400, "Le code est invalide ou expiré. Demandez un nouveau code.");
    }

    let challenge;
    try {
      challenge = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      throw new ApiError(400, "Le code est invalide ou expiré. Demandez un nouveau code.");
    }
    if (challenge.phone !== phone ||
        !Number.isSafeInteger(challenge.expiresAt) ||
        Date.now() > challenge.expiresAt ||
        !/^[a-f0-9]{64}$/.test(challenge.codeDigest || "") ||
        !/^[a-f0-9]{32}$/.test(challenge.nonce || "")) {
      throw new ApiError(400, "Le code est invalide ou expiré. Demandez un nouveau code.");
    }

    const submittedDigest = createHmac("sha256", secret)
      .update(`otp:${phone}:${code}`)
      .digest();
    const expectedDigest = Buffer.from(challenge.codeDigest, "hex");
    if (!timingSafeEqual(expectedDigest, submittedDigest)) {
      throw new ApiError(400, "Le code est invalide ou expiré.");
    }
    return { verified: true };
  }

  async function handle(action, body, ip = "unknown") {
    try {
      let result;
      if (action === "send") result = await sendCode(body, ip);
      else if (action === "verify") result = verifyCode(body, ip);
      else throw new ApiError(404, "Service introuvable.");
      return { statusCode: 200, headers: { "Cache-Control": "no-store" }, body: result };
    } catch (error) {
      if (error instanceof ApiError) {
        return {
          statusCode: error.status,
          headers: { "Cache-Control": "no-store", ...error.headers },
          body: { error: error.message }
        };
      }
      logger.error("Erreur interne du service WhatsApp.", error);
      return {
        statusCode: 500,
        headers: { "Cache-Control": "no-store" },
        body: { error: "Une erreur interne est survenue." }
      };
    }
  }

  return { handle };
}

module.exports = { createVerificationApi };
