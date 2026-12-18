const { createVerificationApi } = require("../../verification-api");

const verificationApi = createVerificationApi();

exports.handler = async event => {
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: { Allow: "POST", "Cache-Control": "no-store" },
      body: JSON.stringify({ error: "Méthode non autorisée." })
    };
  }

  let body;
  try {
    body = JSON.parse(event.body || "");
  } catch {
    return {
      statusCode: 400,
      headers: { "Cache-Control": "no-store" },
      body: JSON.stringify({ error: "La requête est invalide." })
    };
  }

  const rawUrl = event.rawUrl || "";
  let action = event.queryStringParameters?.action;
  if (!action) {
    try {
      action = new URL(rawUrl, "http://localhost").searchParams.get("action");
    } catch {
      action = null;
    }
  }
  if (!action) {
    const route = `${event.path || ""} ${rawUrl}`;
    if (/(?:\/|[?&])(?:send)(?:[/?&]|$)/i.test(route)) action = "send";
    if (/(?:\/|[?&])(?:verify)(?:[/?&]|$)/i.test(route)) action = "verify";
  }
  const ip = event.headers?.["x-nf-client-connection-ip"] || "unknown";
  const result = await verificationApi.handle(action, body, ip);
  return { ...result, body: JSON.stringify(result.body) };
};
