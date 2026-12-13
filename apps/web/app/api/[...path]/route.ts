import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const endpoint = process.env.INTERNAL_API_URL ?? "http://127.0.0.1:8100";

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  if (path.some((part) => part === "." || part === ".." || /[/\\]/.test(part))) {
    return Response.json({ detail: "Invalid API path" }, { status: 400 });
  }
  const target = new URL("/" + path.map(encodeURIComponent).join("/"), endpoint);
  target.search = request.nextUrl.search;
  const headers = new Headers();
  for (const name of ["cookie", "content-type", "x-growthos-request", "accept"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return Response.json({ detail: "Cross-site request blocked" }, { status: 403 });
    }
  }
  try {
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    if (hasBody && Number(request.headers.get("content-length") ?? 0) > 1_200_000) {
      return Response.json({ detail: "Request exceeds the size limit" }, { status: 413 });
    }
    const body = hasBody ? await boundedBody(request) : undefined;
    if (body === null) return Response.json({ detail: "Request exceeds the size limit" }, { status: 413 });
    const response = await fetch(target, {
      method: request.method, headers, body, cache: "no-store",
      redirect: "manual", signal: AbortSignal.timeout(55_000),
    });
    const output = new Headers({ "Cache-Control": "private, no-store" });
    for (const name of ["content-type", "retry-after", "content-disposition"]) {
      const value = response.headers.get(name);
      if (value) output.set(name, value);
    }
    for (const cookie of response.headers.getSetCookie()) output.append("set-cookie", cookie);
    return new Response(response.body, { status: response.status, headers: output });
  } catch {
    return Response.json({ detail: "The workspace service is temporarily unavailable." }, { status: 503 });
  }
}

async function boundedBody(request: NextRequest): Promise<ArrayBuffer | null> {
  const stream = request.body;
  if (!stream) return new ArrayBuffer(0);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1_200_000) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return body.buffer;
}

export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE };
