function error(status, message) {
  return Response.json({ ok: false, error: { message } }, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function onRequest({ request, env }) {
  if (!["GET", "POST"].includes(request.method)) {
    return error(405, "Method not allowed");
  }

  const incoming = new URL(request.url);
  if (request.method === "POST" && request.headers.get("Origin") !== incoming.origin) {
    return error(403, "Invalid origin");
  }
  if (request.method === "POST" && incoming.pathname === "/api/config") {
    return error(403, "Configure the backend on the server");
  }

  let backend;
  try {
    backend = new URL(env.BACKEND_ORIGIN);
    if (backend.protocol !== "https:" || backend.username || backend.password ||
        backend.pathname !== "/" || backend.search || backend.hash ||
        backend.origin === incoming.origin || !env.CF_ACCESS_CLIENT_ID || !env.CF_ACCESS_CLIENT_SECRET) {
      throw new Error("Invalid configuration");
    }
  } catch {
    return error(503, "Backend is not configured");
  }

  backend.pathname = incoming.pathname;
  backend.search = incoming.search;
  const headers = new Headers();
  for (const name of ["accept", "content-type", "range"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const session = request.headers.get("Cookie")?.match(/(?:^|;\s*)(shortdrama_session=[A-Za-z0-9_-]+)/);
  if (session) headers.set("Cookie", session[1]);
  if (request.method === "POST") headers.set("Origin", backend.origin);
  headers.set("CF-Access-Client-Id", env.CF_ACCESS_CLIENT_ID);
  headers.set("CF-Access-Client-Secret", env.CF_ACCESS_CLIENT_SECRET);

  try {
    const response = await fetch(backend, {
      method: request.method,
      headers,
      body: request.method === "POST" ? request.body : undefined,
      redirect: "manual",
    });
    if (response.status >= 300 && response.status < 400) {
      return error(502, "Backend returned an unexpected redirect");
    }
    const resultHeaders = new Headers(response.headers);
    resultHeaders.delete("Set-Cookie");
    const cookie = response.headers.get("Set-Cookie");
    if (cookie?.startsWith("shortdrama_session=")) resultHeaders.append("Set-Cookie", cookie);
    resultHeaders.set("Cache-Control", "no-store");
    return new Response(response.body, { status: response.status, headers: resultHeaders });
  } catch {
    return error(502, "Backend unavailable");
  }
}
