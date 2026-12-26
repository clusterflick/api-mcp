import { Firestore } from "@clusterflick/accounts/firestore";
import { getAccessToken } from "@clusterflick/accounts/google-auth";
import { readFavouriteVenues, readList } from "@clusterflick/accounts/lists";

/**
 * A reader's watchlist, Seen list and venues, as the ids the catalogue's
 * filters take: the keys of `users/{uid}`'s `watchlist`, `seen` and
 * `favouriteVenues`, the fields the site writes them to.
 *
 * Held in the isolate for `LISTS_TTL_MS`: an assistant often makes several
 * calls to answer one question, and a busy one could otherwise use up the
 * day's free Firestore reads for every reader. Short, since a film marked
 * seen on the site a minute ago mustn't be suggested. Each read is of one
 * document, masked to those three fields. If that ever costs too much, the
 * site already tells api-profiles when a reader's lists change, and could
 * tell this Worker too.
 */
export type ReaderLists = {
  watchlist: Set<string>;
  seen: Set<string>;
  venues: Set<string>;
};

const FIELDS = ["watchlist", "seen", "favouriteVenues"];

/** How long a reader's lists are used before Firestore is asked again. */
export const LISTS_TTL_MS = 30_000;

const held = new Map<string, { lists: ReaderLists; readAt: number }>();

/** For the tests: forget every reader's lists, as a new isolate would. */
export function clearReaderLists() {
  held.clear();
}

/**
 * Throws `UpstreamError` when Firestore can't be asked. A failure isn't
 * remembered, and lists past their time are never used in its place.
 */
export async function readReaderLists(
  env: Pick<Env, "FIREBASE_PROJECT_ID" | "FIREBASE_SERVICE_ACCOUNT">,
  uid: string,
  now = Date.now(),
): Promise<ReaderLists> {
  const known = held.get(uid);
  if (known && now - known.readAt < LISTS_TTL_MS) return known.lists;
  // Dropped once they're out of date, so an isolate holds only the lists of
  // readers who've just called.
  for (const [reader, { readAt }] of held) {
    if (now - readAt >= LISTS_TTL_MS) held.delete(reader);
  }
  const db = new Firestore(env.FIREBASE_PROJECT_ID, () =>
    getAccessToken(env.FIREBASE_SERVICE_ACCOUNT),
  );
  const [user] = await db.batchGet([`users/${uid}`], FIELDS);
  const lists: ReaderLists = {
    watchlist: new Set(Object.keys(readList(user?.watchlist))),
    seen: new Set(Object.keys(readList(user?.seen))),
    venues: new Set(Object.keys(readFavouriteVenues(user?.favouriteVenues))),
  };
  held.set(uid, { lists, readAt: now });
  return lists;
}
