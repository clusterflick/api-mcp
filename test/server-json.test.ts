import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import server from "../server.json";
import { MCP_PATH } from "../src/handler";
import { SERVER_VERSION } from "../src/tools";

/** What the MCP Registry is told, held to what the Worker says of itself. */
describe("server.json", () => {
  it("gives the version the server reports", () => {
    expect(server.version).toBe(SERVER_VERSION);
  });

  it("gives the address assistants reach it at", () => {
    expect(server.remotes).toEqual([
      { type: "streamable-http", url: `${env.MCP_ORIGIN}${MCP_PATH}` },
    ]);
  });

  // The registry refuses a longer one.
  it("keeps the description to 100 characters", () => {
    expect(server.description.length).toBeLessThanOrEqual(100);
  });
});
