import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CALL_BYTES, MAX_REGISTRATION_BYTES } from "../src/limits";
import {
  authorizeUrl,
  call,
  connect,
  MCP,
  registerClient,
  request,
  resetWorker,
  serveSite,
  signIn,
} from "./helpers";

beforeEach(() => {
  resetWorker();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const listVenues = (id: number) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name: "list_venues", arguments: {} },
});

const post = (token: string, body: BodyInit) =>
  request(`${MCP}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
    },
    body,
  });

const register = (body: BodyInit) =>
  request(`${MCP}/oauth/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": "192.0.2.1",
    },
    body,
  });

const registration = (client_name: string) =>
  JSON.stringify({
    client_name,
    redirect_uris: ["https://assistant.example/callback"],
    token_endpoint_auth_method: "none",
  });

/** A body sent in pieces, so with no `Content-Length` to go by. */
const streamed = (text: string) => new Response(text).body!;

const stored = async () => (await env.OAUTH_KV.list()).keys.length;

describe("a call", () => {
  it("is answered one at a time, never as a batch", async () => {
    const { requests } = serveSite();
    const token = await signIn();
    const one = await post(token, JSON.stringify(listVenues(1)));
    // Read to the end: it's still being answered until then.
    expect(await one.text()).toContain("totalVenues");

    requests.length = 0;
    for (const batch of [
      JSON.stringify([listVenues(1), listVenues(2)]),
      ` \n${JSON.stringify([listVenues(1)])}`,
    ]) {
      const response = await post(token, batch);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: -32600 } });
    }
    expect(requests).toEqual([]);
  });

  it("is refused when it's too big, whether or not it says so", async () => {
    serveSite();
    const token = await signIn();
    const big = JSON.stringify({
      ...listVenues(1),
      padding: "x".repeat(MAX_CALL_BYTES),
    });
    expect((await post(token, big)).status).toBe(413);
    expect((await post(token, streamed(big))).status).toBe(413);
  });

  it("can't hold endless values, or endless words in one", async () => {
    serveSite();
    const client = await connect();
    for (const args of [
      { cast: Array.from({ length: 51 }, () => "Agnès Varda") },
      { cast: ["x".repeat(201)] },
      { title: "x".repeat(301) },
      { near: "x".repeat(201) },
    ]) {
      const { error } = await call(client, "search_screenings", args);
      expect(error).toMatch(/too big/i);
    }
  });
});

describe("registering", () => {
  it("is refused when it's too big, storing nothing", async () => {
    const before = await stored();
    const big = registration("x".repeat(MAX_REGISTRATION_BYTES));
    expect((await register(big)).status).toBe(413);
    expect((await register(streamed(big))).status).toBe(413);
    expect(await stored()).toBe(before);
    expect((await register(registration("Fine"))).status).toBe(201);
  });

  it("is limited per IP, storing nothing", async () => {
    const before = await stored();
    vi.mocked(env.SIGN_IN_LIMIT.limit).mockResolvedValue({ success: false });
    const response = await register(registration("One too many"));
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(env.SIGN_IN_LIMIT.limit).toHaveBeenLastCalledWith({
      key: "/oauth/register:192.0.2.1",
    });
    expect(await stored()).toBe(before);
  });
});

describe("the consent page", () => {
  it("is limited per IP, storing nothing", async () => {
    const { url } = await authorizeUrl(await registerClient());
    const before = await stored();
    vi.mocked(env.SIGN_IN_LIMIT.limit).mockResolvedValue({ success: false });
    const response = await request(url, {
      headers: { "CF-Connecting-IP": "192.0.2.1" },
    });
    expect(response.status).toBe(429);
    expect(await response.text()).toContain("Too many sign-ins just now");
    expect(env.SIGN_IN_LIMIT.limit).toHaveBeenLastCalledWith({
      key: "/authorize:192.0.2.1",
    });
    expect(await stored()).toBe(before);
  });
});
