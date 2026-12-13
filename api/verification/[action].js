const { createVerificationApi } = require("../../verification-api");

const verificationApi = createVerificationApi();

module.exports = async (request, response) => {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.setHeader("Cache-Control", "no-store");
    response.status(405).json({ error: "Méthode non autorisée." });
    return;
  }

  let body = request.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      response.setHeader("Cache-Control", "no-store");
      response.status(400).json({ error: "La requête est invalide." });
      return;
    }
  }

  const action = Array.isArray(request.query.action) ? request.query.action[0] : request.query.action;
  const ip = request.headers["x-real-ip"] || request.socket.remoteAddress || "unknown";
  const result = await verificationApi.handle(action, body, ip);
  response.setHeader("Cache-Control", "no-store");
  for (const [name, value] of Object.entries(result.headers)) response.setHeader(name, value);
  response.status(result.statusCode).json(result.body);
};
