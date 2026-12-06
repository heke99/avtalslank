import type { Session } from "@supabase/supabase-js";
import { supabase } from "./client";

const storageKey = "al.password-recovery";

function sessionId(session: Session) {
  try {
    const payload = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const id = JSON.parse(atob(payload)).session_id;
    return typeof id === "string" && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

export function forgetRecoverySession() {
  try { sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
}

supabase.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_OUT") forgetRecoverySession();
  if (event !== "PASSWORD_RECOVERY" || !session) return;
  const id = sessionId(session);
  if (!id) return;
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({
      id, user: session.user.id, until: Date.now() + 30 * 60_000,
    }));
  } catch { /* A recovery session requires an available browser session store. */ }
});

export function isRecoverySession(session: Session | null) {
  if (!session) return false;
  try {
    const marker = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    return Boolean(marker?.id && marker.id === sessionId(session) &&
      marker.user === session.user.id && marker.until > Date.now());
  } catch {
    return false;
  }
}
