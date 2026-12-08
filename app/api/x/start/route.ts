import { createHash, randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { setSetting } from "@/lib/sql";

export async function GET(request: Request) {
  const clientId = process.env.ACC_X_CLIENT_ID?.trim();
  const back = new URL(request.url).searchParams.get("from") === "onboarding" ? "/onboarding" : "/settings";
  if (!clientId) {
    redirect(`${back}?error=` + encodeURIComponent("X isn't configured. Add ACC_X_CLIENT_ID, or skip this."));
  }
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("hex");
  const db = getDb();
  setSetting(db, "oauth_state", state);
  setSetting(db, "oauth_verifier", verifier);
  setSetting(db, "oauth_return", back);
  const redirectUri = process.env.ACC_X_REDIRECT_URI?.trim() || "http://127.0.0.1:3000/api/x/callback";
  const url = new URL("https://twitter.com/i/oauth2/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", "tweet.read users.read offline.access");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  redirect(url.toString());
}
