/**
 * The proof OpenAI's plugin portal asks for that this host is ours: the token
 * it gave, as plain text and nothing else. A 404 while there isn't one.
 * Undefined for any other address, which carries on as usual.
 */

export const OPENAI_CHALLENGE_PATH = "/.well-known/openai-apps-challenge";

export function answerOpenAiChallenge(
  request: Request,
  env: { OPENAI_APPS_CHALLENGE: string },
): Response | undefined {
  if (new URL(request.url).pathname !== OPENAI_CHALLENGE_PATH) return undefined;
  const headers = {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
  };
  return env.OPENAI_APPS_CHALLENGE
    ? new Response(env.OPENAI_APPS_CHALLENGE, { headers })
    : new Response("Not found", { status: 404, headers });
}
