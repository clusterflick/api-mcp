import { htmlResponse, noticePage } from "./pages";

/**
 * What the Worker refuses before doing any work: the addresses anyone can
 * reach without signing in that write to the OAuth store, and bodies far
 * bigger than an assistant has reason to send. KV's writes and storage are
 * billed, and Cloudflare's Workers spending limit doesn't cover them.
 */

export const REGISTER_PATH = "/oauth/register";

/**
 * A registration is a name and a few addresses, and is kept for 90 days. The
 * OAuth library's own ceiling is 1MB, all of it stored.
 */
export const MAX_REGISTRATION_BYTES = 8 * 1024;

/** A tool call is a few short values. The MCP SDK's own ceiling is 4MB. */
export const MAX_CALL_BYTES = 64 * 1024;

/**
 * The request's body as text, or undefined once it's over `max` bytes: what
 * arrives is counted, since `Content-Length` can be left out.
 */
export async function readBody(
  request: Request,
  max: number,
): Promise<string | undefined> {
  if (Number(request.headers.get("Content-Length")) > max) return undefined;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return undefined;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** As the OAuth library answers a registration, readable from any page. */
const registrationRefused = (
  status: number,
  error: string,
  error_description: string,
  headers: HeadersInit = {},
) =>
  Response.json(
    { error, error_description },
    {
      status,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
        ...headers,
      },
    },
  );

/**
 * A request to one of the open addresses, checked: a refusal, or the request
 * to carry on with. Everything else is passed straight through.
 *
 * Limited per IP, as nobody has signed in yet. Assistants register from their
 * own servers, so one IP can be many readers: `SIGN_IN_LIMIT` is generous,
 * and each address has its own count.
 */
export async function checkOpenRequest(
  request: Request,
  env: Pick<Env, "SIGN_IN_LIMIT">,
  authorizePath: string,
): Promise<Response | Request> {
  const { pathname } = new URL(request.url);
  const registering = pathname === REGISTER_PATH && request.method === "POST";
  if (!registering && pathname !== authorizePath) return request;

  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.SIGN_IN_LIMIT.limit({
    key: `${pathname}:${ip}`,
  });
  if (!success) {
    console.log(
      JSON.stringify({ event: "mcp-sign-in", state: "limited", pathname }),
    );
    if (registering) {
      return registrationRefused(
        429,
        "temporarily_unavailable",
        "Too many registrations. Try again in a minute.",
        { "Retry-After": "60" },
      );
    }
    return htmlResponse(
      noticePage(
        "Too many sign-ins just now",
        "Wait a minute, then start connecting again from your assistant.",
      ),
      { status: 429, headers: new Headers({ "Retry-After": "60" }) },
    );
  }
  if (!registering) return request;

  const body = await readBody(request, MAX_REGISTRATION_BYTES);
  if (body === undefined) {
    return registrationRefused(
      413,
      "invalid_client_metadata",
      `A registration can't be over ${MAX_REGISTRATION_BYTES} bytes.`,
    );
  }
  return new Request(request, { body });
}
