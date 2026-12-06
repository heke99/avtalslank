const key = "al.join";
const lifetime = 7 * 86400000;
export const invitationToken = /^[a-f0-9]{64}$/;

type PendingInvitation = {token: string; until: number};

export function readPendingInvitation(): PendingInvitation | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof value?.token === "string" && invitationToken.test(value.token)
      && Number.isFinite(value.until) && value.until > Date.now()) return value;
  } catch {
    // The explicit link remains usable when storage is unavailable.
  }
}

export function rememberInvitation(token: string) {
  if (!invitationToken.test(token) || readPendingInvitation()?.token === token) return;
  try { localStorage.setItem(key, JSON.stringify({token, until: Date.now() + lifetime})); }
  catch { /* Continue with the explicit link in the current tab. */ }
}

export function clearExpiredInvitation() {
  try {
    if (localStorage.getItem(key) !== null && !readPendingInvitation()) localStorage.removeItem(key);
  } catch { /* Continue without storage. */ }
}

export function forgetInvitation(token: string) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (value?.token === token) localStorage.removeItem(key);
  } catch { /* Acceptance does not depend on storage access. */ }
}

export function invitationFromLocation() {
  const fragment = location.hash.slice(1);
  if (fragment) {
    const tokens = new URLSearchParams(fragment).getAll("token");
    return tokens.length === 1 && invitationToken.test(tokens[0]) ? tokens[0] : "";
  }
  return readPendingInvitation()?.token ?? "";
}
