import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "./lib/pages-proxy.mjs";

const originalFetch = globalThis.fetch;
const env = {
  BACKEND_ORIGIN: "https://backend.example.com",
  CF_ACCESS_CLIENT_ID: "test-id",
  CF_ACCESS_CLIENT_SECRET: "test-secret",
};

afterEach(() => { globalThis.fetch = originalFetch; });

test("proxies API requests with a session and service credentials", async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(url.href, "https://backend.example.com/api/all/rank?x=1");
    assert.equal(options.headers.get("Origin"), "https://backend.example.com");
    assert.equal(options.headers.get("Cookie"), "shortdrama_session=abc_123");
    assert.equal(options.headers.get("CF-Access-Client-Id"), "test-id");
    assert.equal(options.headers.get("CF-Access-Client-Secret"), "test-secret");
    assert.equal(await new Response(options.body).text(), '{"language":"en"}');
    assert.equal(options.redirect, "manual");
    return new Response('{"ok":true}', {
      headers: { "Set-Cookie": "shortdrama_session=abc_123; HttpOnly; SameSite=Strict; Path=/" },
    });
  };
  const request = new Request("https://player.example.com/api/all/rank?x=1", {
    method: "POST",
    headers: {
      Origin: "https://player.example.com",
      Cookie: "CF_Authorization=private; shortdrama_session=abc_123",
      "Content-Type": "application/json",
    },
    body: '{"language":"en"}',
  });
  const response = await onRequest({ request, env });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Set-Cookie"), /^shortdrama_session=/);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("preserves media ranges and does not forward other cookies", async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(url.href, "https://backend.example.com/media/token?part=1");
    assert.equal(options.headers.get("Range"), "bytes=0-100");
    assert.equal(options.headers.get("Cookie"), null);
    return new Response("video", {
      status: 206,
      headers: { "Content-Range": "bytes 0-4/5", "Set-Cookie": "other=ignored" },
    });
  };
  const request = new Request("https://player.example.com/media/token?part=1", {
    headers: { Range: "bytes=0-100", Cookie: "other=private" },
  });
  const response = await onRequest({ request, env });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("Content-Range"), "bytes 0-4/5");
  assert.equal(response.headers.get("Set-Cookie"), null);
  assert.equal(await response.text(), "video");
});

test("rejects unsafe configuration, cross-origin posts, and redirects", async () => {
  const get = new Request("https://player.example.com/api/health");
  assert.equal((await onRequest({ request: get, env: {} })).status, 503);
  assert.equal((await onRequest({ request: get, env: { ...env, BACKEND_ORIGIN: "http://localhost:8790" } })).status, 503);
  assert.equal((await onRequest({ request: get, env: { ...env, BACKEND_ORIGIN: "https://player.example.com" } })).status, 503);
  const post = new Request(get.url, { method: "POST", headers: { Origin: "https://evil.example.com" } });
  assert.equal((await onRequest({ request: post, env })).status, 403);
  const config = new Request("https://player.example.com/api/config", {
    method: "POST",
    headers: { Origin: "https://player.example.com" },
  });
  assert.equal((await onRequest({ request: config, env })).status, 403);
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { Location: "https://evil.example.com" } });
  assert.equal((await onRequest({ request: get, env })).status, 502);
});
