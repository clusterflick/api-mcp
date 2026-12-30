import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mcp from "../chatgpt/mcp.json";
import plugin from "../chatgpt/plugin.json";
import { isChatGpt } from "../src/clients";
import {
  call,
  CHATGPT_CLIENT_ID,
  connect,
  MCP,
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

describe("isChatGpt", () => {
  it("is a client whose document is on chatgpt.com", () => {
    expect(isChatGpt(CHATGPT_CLIENT_ID)).toBe(true);
    expect(isChatGpt("https://chatgpt.com/oauth/abc123/client.json")).toBe(
      true,
    );
  });

  it("is no other, whatever it's called", () => {
    for (const id of [
      "",
      "ChatGPT",
      "x7Yq2",
      "http://chatgpt.com/oauth/client.json",
      "https://chatgpt.com.evil.example/client.json",
      "https://evil.example/chatgpt.com/client.json",
      "https://claude.ai/oauth/client.json",
    ]) {
      expect(isChatGpt(id)).toBe(false);
    }
  });
});

describe("a connection made by ChatGPT", () => {
  const asChatGpt = async () =>
    connect(await signIn(undefined, { clientId: CHATGPT_CLIENT_ID }));

  it("gets the film's page and no booking links, from either tool", async () => {
    serveSite();
    const client = await asChatGpt();
    const search = await call(client, "search_screenings");
    const film = await call(client, "get_film", { title: "Halloween" });
    for (const { value } of [search, film]) {
      expect(JSON.stringify(value)).toContain(
        "https://clusterflick.com/movies",
      );
      expect(JSON.stringify(value)).toContain('"showings":[{');
      expect(JSON.stringify(value)).not.toMatch(/bookingUrl|\/book\//);
    }
    expect(client.getInstructions()).not.toContain("bookingUrl");
    expect(client.getInstructions()).toContain("where to book it");
  });

  it("leaves every other assistant's as they were", async () => {
    serveSite();
    const client = await connect();
    const { value } = await call(client, "search_screenings");
    expect(value.films[0].showings[0].bookingUrl).toMatch(/^https:/);
    expect(client.getInstructions()).toContain("`bookingUrl` to book");
    expect(client.getInstructions()).toContain("`yourVenue`");
  });
});

describe("the domain check", () => {
  const url = `${MCP}/.well-known/openai-apps-challenge`;

  it("serves the token alone, as plain text", async () => {
    const response = await request(url, undefined, {
      ...env,
      OPENAI_APPS_CHALLENGE: "token-123",
    } as unknown as Env);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/plain");
    expect(await response.text()).toBe("token-123");
  });

  it("isn't there without one", async () => {
    const response = await request(url, undefined, {
      ...env,
      OPENAI_APPS_CHALLENGE: "",
    } as unknown as Env);
    expect(response.status).toBe(404);
  });
});

/** What ChatGPT's directory is told, held to the Worker and its own limits. */
describe("the ChatGPT plugin", () => {
  const { interface: listing, review } = plugin.extensions["com.openai"];

  it("gives the addresses the Worker says it signs in at", async () => {
    const [server] = Object.values(mcp.mcpServers);
    const { auth } = server.extensions["com.openai"];
    const metadata = (await (
      await request(`${MCP}/.well-known/oauth-authorization-server`)
    ).json()) as Record<string, unknown>;
    expect(server.url).toBe(`${env.MCP_ORIGIN}/mcp`);
    expect(auth.authorizationUrl).toBe(metadata.authorization_endpoint);
    expect(auth.tokenUrl).toBe(metadata.token_endpoint);
    expect(auth.client.mode).toBe("cimd");
    expect(metadata.client_id_metadata_document_supported).toBe(true);
    expect(metadata.token_endpoint_auth_methods_supported).toContain("none");
  });

  it("has the test cases a review needs, naming tools there are", async () => {
    serveSite();
    const { tools } = await (await connect()).listTools();
    const names = tools.map(({ name }) => name);
    const { positive, negative } = review.test_cases;
    expect(positive).toHaveLength(5);
    expect(negative).toHaveLength(3);
    for (const { tools_triggered } of positive) {
      expect(names).toContain(tools_triggered);
    }
    expect(new Set(positive.map((c) => c.tools_triggered)).size).toBe(3);
  });

  it("keeps to the portal's limits", () => {
    expect(listing.displayName.length).toBeLessThanOrEqual(30);
    expect(listing.shortDescription.length).toBeLessThanOrEqual(30);
    expect(listing.longDescription.length).toBeLessThanOrEqual(4000);
    expect(listing.defaultPrompt.length).toBeLessThanOrEqual(3);
    for (const prompt of listing.defaultPrompt) {
      expect(prompt.length).toBeLessThanOrEqual(128);
    }
  });
});
