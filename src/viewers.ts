import type { Context } from "hono";
import type { Bindings } from "./lib/types";
import { isAuthorized } from "./routes/internal";

type Viewer = { name: string; created: string };
export async function linkId(token: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

// Only reachable through the Worker's internal binding.
export class ViewerRegistry {
  constructor(private readonly state: DurableObjectState) {}
  async fetch(request: Request): Promise<Response> {
    const store = this.state.storage;
    const key = new URL(request.url).pathname.slice(1);
    if (request.method === "POST" && !key) {
      const { name } = await request.json<{ name: string }>();
      const token = crypto.randomUUID() + crypto.randomUUID();
      const id = await linkId(token);
      await store.put(id, { name, created: new Date().toISOString() });
      return Response.json({ token, id });
    }
    if (!key) return Response.json(Array.from(await store.list<Viewer>(), ([id,v]) => ({ id, ...v })));
    if (request.method === "DELETE") {
      await store.delete(key);
      return new Response(null, {status: 204});
    }
    return new Response(null, {status: await store.get(key) ? 204 : 403});
  }
}

export function registry(env: Bindings) {
  return env.VIEWERS.get(env.VIEWERS.idFromName("library"));
}

export async function manageViewers(c: Context<{Bindings: Bindings}>) {
  c.header("Cache-Control", "no-store");
  if (!c.req.header("Authorization") || !await isAuthorized(c)) return c.json({error:"Unauthorized"},401);
  const stub = registry(c.env);
  if (c.req.method === "POST") {
    const data = await c.req.json().catch(() => null);
    if (typeof data?.name !== "string" || !data.name.trim() || data.name.trim().length > 80)
      return c.json({error:"Nhập tên từ 1 đến 80 ký tự"},400);
    const created = await stub.fetch("https://registry/", {method:"POST",body:JSON.stringify({name:data.name.trim()})});
    const {token,id} = await created.json<{token:string;id:string}>();
    return c.json({id, url:new URL(c.req.url).origin + "/v/" + token + "/manifest.json"},201);
  }
  const id = c.req.param("id") ?? "";
  if (c.req.method === "DELETE" && !/^[a-f0-9]{64}$/.test(id)) return c.json({error:"Invalid ID"},400);
  const result = await stub.fetch("https://registry/" + id, {method:c.req.method});
  return new Response(result.body,{status:result.status,headers:{"cache-control":"no-store","content-type":"application/json"}});
}
