import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { finishHandoff, listPending } from "@/lib/handoff";
import { getSetting, setSetting } from "@/lib/sql";
import { assertCanCall, recordCall } from "@/lib/xguard";

export async function GET(request: Request) {
  const incoming = new URL(request.url);
  const code = incoming.searchParams.get("code") || "";
  const state = incoming.searchParams.get("state") || "";
  const db = getDb();
  if (!code || state !== getSetting(db, "oauth_state")) {
    redirect("/settings?error=" + encodeURIComponent("X sent back a login ACC did not start."));
  }
  const clientId = process.env.ACC_X_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.ACC_X_CLIENT_SECRET?.trim() || "";
  const redirectUri = process.env.ACC_X_REDIRECT_URI?.trim() || "http://127.0.0.1:3000/api/x/callback";
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: getSetting(db, "oauth_verifier"),
    client_id: clientId,
  });
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  if (clientSecret) {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
  }
  const tokenResponse = await fetch("https://api.twitter.com/2/oauth2/token", { method: "POST", headers, body });
  const tokenPayload = (await tokenResponse.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    scope?: string;
  } | null;
  if (!tokenResponse.ok || !tokenPayload?.access_token) {
    redirect("/settings?error=" + encodeURIComponent(tokenPayload?.error_description || "X did not return a read token."));
  }
  if (tokenPayload.scope && /tweet\.write|dm\.write|like\.write|follows\.write/.test(tokenPayload.scope)) {
    redirect("/settings?error=" + encodeURIComponent("X returned a write scope. ACC refused to store that token."));
  }
  setSetting(db, "x_access_token", tokenPayload.access_token);
  setSetting(db, "x_refresh_token", tokenPayload.refresh_token || "");
  setSetting(db, "x_expires_at", String(Date.now() + (tokenPayload.expires_in || 7200) * 1000));
  try {
    assertCanCall(db, "read");
    recordCall(db, "read");
    const me = await fetch("https://api.twitter.com/2/users/me?user.fields=public_metrics", {
      headers: { Authorization: `Bearer ${tokenPayload.access_token}` },
    });
    const profile = (await me.json().catch(() => null)) as {
      data?: { id?: string; username?: string; public_metrics?: { followers_count?: number } };
    } | null;
    if (profile?.data?.id) setSetting(db, "x_user_id", profile.data.id);
    if (profile?.data?.username) setSetting(db, "x_username", profile.data.username);
    const followers = profile?.data?.public_metrics?.followers_count;
    if (typeof followers === "number") {
      const { istDate } = await import("@/lib/ist");
      const { run } = await import("@/lib/sql");
      run(
        db,
        `INSERT INTO stat_snapshots (day, followers) VALUES (?, ?)
         ON CONFLICT(day) DO UPDATE SET followers = excluded.followers`,
        [istDate(), followers],
      );
    }
  } catch {
    // The token is stored. Stats can wait if the cap is already spent.
  }
  const pending = listPending(db).find((item) => item.kind === "x_sign_in");
  if (pending) {
    const result = await finishHandoff(db, pending.id);
    if (result.done) redirect(result.resumePath);
    redirect(`/handoff/${pending.id}`);
  }
  const back = getSetting(db, "oauth_return") || "/settings";
  redirect(`${back}?saved=x`);
}
