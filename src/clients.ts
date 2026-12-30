/**
 * Which assistant a connection belongs to, where that changes the answer.
 */

/**
 * Whether a client is ChatGPT. It identifies itself by its Client ID Metadata
 * Document, whose address is its client id and was fetched from its domain at
 * sign-in, so nothing else can pass for it. A client that registered instead
 * has an id of the OAuth library's making and only a name of its own choosing,
 * so it's never taken for ChatGPT.
 */
export function isChatGpt(clientId: string): boolean {
  if (!URL.canParse(clientId)) return false;
  const { protocol, hostname } = new URL(clientId);
  return protocol === "https:" && hostname === "chatgpt.com";
}
