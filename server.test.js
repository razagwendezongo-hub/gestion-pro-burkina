const assert = require("node:assert/strict");
const { after, test } = require("node:test");
const { createServer } = require("./server");

const env = {
  WHATSAPP_ACCESS_TOKEN: "test-access-token",
  WHATSAPP_PHONE_NUMBER_ID: "123456789",
  WHATSAPP_TEMPLATE_NAME: "verification_code",
  WHATSAPP_TEMPLATE_LANGUAGE: "fr",
  WHATSAPP_GRAPH_API_VERSION: "v27.0",
  OTP_SECRET: "test-secret-with-more-than-thirty-two-characters"
};

async function startServer(options) {
  const server = createServer(options);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function postJson(baseUrl, route, body) {
  return fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

test("sends a WhatsApp authentication template and verifies the code server-side", async () => {
  const calls = [];
  const baseUrl = await startServer({
    env,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.test" }] }) };
    },
    logger: { error() {} }
  });

  const sendResponse = await postJson(baseUrl, "/api/verification/send", { phone: "+226 70 12-34-56" });
  assert.equal(sendResponse.status, 200);
  const sendResult = await sendResponse.json();
  assert.equal(sendResult.sent, true);
  assert.equal(typeof sendResult.ticket, "string");
  assert.equal("code" in sendResult, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://graph.facebook.com/v27.0/123456789/messages");
  assert.equal(calls[0].options.headers.Authorization, "Bearer test-access-token");

  const template = JSON.parse(calls[0].options.body).template;
  assert.equal(template.name, "verification_code");
  assert.equal(template.language.code, "fr");
  const code = template.components[0].parameters[0].text;
  assert.match(code, /^\d{6}$/);

  const tamperedTicket = sendResult.ticket.slice(0, -1) + (sendResult.ticket.endsWith("A") ? "B" : "A");
  const tamperedResponse = await postJson(baseUrl, "/api/verification/verify", {
    phone: "+22670123456",
    code,
    ticket: tamperedTicket
  });
  assert.equal(tamperedResponse.status, 400);

  const wrongCode = String((Number(code) + 1) % 1000000).padStart(6, "0");
  const invalidResponse = await postJson(baseUrl, "/api/verification/verify", {
    phone: "+22670123456",
    code: wrongCode,
    ticket: sendResult.ticket
  });
  assert.equal(invalidResponse.status, 400);

  const verifyResponse = await postJson(baseUrl, "/api/verification/verify", {
    phone: "+22670123456",
    code,
    ticket: sendResult.ticket
  });
  assert.equal(verifyResponse.status, 200);
  assert.deepEqual(await verifyResponse.json(), { verified: true });
});

test("rejects local phone formats without contacting Meta", async () => {
  let apiCalled = false;
  const baseUrl = await startServer({
    env,
    fetchImpl: async () => {
      apiCalled = true;
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.test" }] }) };
    },
    logger: { error() {} }
  });

  const response = await postJson(baseUrl, "/api/verification/send", { phone: "70123456" });
  assert.equal(response.status, 400);
  assert.equal(apiCalled, false);
});

test("reports missing Meta configuration instead of claiming the code was sent", async () => {
  let apiCalled = false;
  const baseUrl = await startServer({
    env: {},
    fetchImpl: async () => {
      apiCalled = true;
      throw new Error("Meta should not be called without configuration");
    },
    logger: { error() {} }
  });

  const response = await postJson(baseUrl, "/api/verification/send", { phone: "+22670123456" });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /pas encore configuré/);
  assert.equal(apiCalled, false);
});
