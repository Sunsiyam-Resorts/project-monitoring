// An in-memory portal API for the UI tests: it answers the browser's /api/index?action=…
// requests as the Go server does (state, command, file, session, end-session, logout),
// running the workflow rules from src/domain on a fictional workspace. `userId` is the user
// signed in to this browser; null is signed out. Signing in itself is Microsoft's, so the
// tests set userId and reload the app, as the page loads after a Microsoft sign-in.
import { apply, migrateState, supportingFile, visibleState } from "../../src/domain/domain.ts";
import type { State, User } from "../../src/domain/types.ts";

/** The fetch response members the app reads. */
export interface FakeResponse { ok: boolean; status: number; json(): Promise<unknown> }

export interface FakePortal {
  /** The stored workspace, as the database holds it. */
  state: State;
  userId: string | null;
  fetch(url: string, options?: { method?: string; body?: string }): Promise<FakeResponse>;
}

// The user as the server sends it: without sign-in secrets.
const safeUser = (u: User): User => {
  const { passwordHash: _p, totpSecret: _t, lastTotp: _l, ...rest } = structuredClone(u);
  return rest;
};

export function fakePortal(state: State, userId: string | null = null): FakePortal {
  // The server migrates the stored workspace when it loads it.
  migrateState(state);
  const portal: FakePortal = {
    state,
    userId,
    async fetch(url, options = {}) {
      const respond = (status: number, body: unknown): FakeResponse => ({ ok: status < 400, status, json: async () => body });
      const query = new URL(url, "http://localhost").searchParams;
      const action = query.get("action");
      const user = portal.state.users.find((u) => u.id === portal.userId && u.active !== false);
      if (!user) return respond(401, { error: "Sign in required" });
      try {
        if (action === "logout" || action === "end-session") {
          portal.userId = null;
          return respond(200, { ok: true });
        }
        if (action === "session") return respond(200, { ok: true });
        if (action === "file") {
          const q = { id: query.get("id") ?? undefined, kind: query.get("kind") ?? undefined, index: query.get("index") ?? 0, version: query.get("version") ?? undefined, side: query.get("side") ?? "data" };
          return respond(200, { file: supportingFile(portal.state, user, q as Parameters<typeof supportingFile>[2]) });
        }
        if (action === "command") {
          // One transaction: the stored workspace changes only when the whole command succeeds.
          const next = structuredClone(portal.state);
          apply(next, user, JSON.parse(options.body || "{}"));
          portal.state = next;
        } else if (action !== "state") return respond(404, { error: "Unknown endpoint" });
        const current = portal.state.users.find((u) => u.id === user.id)!;
        return respond(200, { user: safeUser(current), state: visibleState(portal.state, current) });
      } catch (e) {
        return respond(400, { error: (e as Error).message });
      }
    },
  };
  return portal;
}
