const { createServer: createHttpServer } = require("node:http");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { createVerificationApi } = require("./verification-api");

const ROOT = __dirname;
const STATIC_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/verification.js", ["verification.js", "text/javascript; charset=utf-8"]],
  ["/service-worker.js", ["service-worker.js", "text/javascript; charset=utf-8"]],
  ["/manifest.json", ["manifest.json", "application/manifest+json; charset=utf-8"]],
  ["/icon-192.png", ["icon-192.png", "image/png"]],
  ["/icon-512.png", ["icon-512.png", "image/png"]]
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, value, headers = {}) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });
  response.end(JSON.stringify(value));
}

async function readJsonBody(request) {
  if (!request.headers["content-type"]?.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "La requête doit être au format JSON.");
  }

  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 4096) throw new HttpError(413, "La requête est trop volumineuse.");
    chunks.push(chunk);
  }

  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "La requête est invalide.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "La requête est invalide.");
  }
  return value;
}

function createServer(options = {}) {
  const verificationApi = createVerificationApi(options);
  const logger = options.logger || console;

  return createHttpServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    try {
      const apiMatch = url.pathname.match(/^\/api\/verification\/(send|verify)$/);
      if (apiMatch && request.method === "POST") {
        const body = await readJsonBody(request);
        const result = await verificationApi.handle(apiMatch[1], body, request.socket.remoteAddress || "unknown");
        sendJson(response, result.statusCode, result.body, result.headers);
        return;
      }
      if (url.pathname.startsWith("/api/")) {
        response.setHeader("Allow", "POST");
        sendJson(response, 404, { error: "Service introuvable." });
        return;
      }

      const file = STATIC_FILES.get(url.pathname);
      if (!file || (request.method !== "GET" && request.method !== "HEAD")) {
        response.writeHead(file ? 405 : 404, {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff"
        });
        response.end(file ? "Méthode non autorisée." : "Page introuvable.");
        return;
      }

      const contents = await readFile(path.join(ROOT, file[0]));
      response.writeHead(200, {
        "Cache-Control": "no-cache",
        "Content-Type": file[1],
        "X-Content-Type-Options": "nosniff"
      });
      response.end(request.method === "HEAD" ? undefined : contents);
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { error: error.message });
        return;
      }
      logger.error("Erreur interne du serveur.", error);
      sendJson(response, 500, { error: "Une erreur interne est survenue." });
    }
  });
}

if (require.main === module) {
  const server = createServer();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, "0.0.0.0", () => {
    console.log(`Gestion Financière Pro écoute sur le port ${port}.`);
  });
}

module.exports = { createServer };
