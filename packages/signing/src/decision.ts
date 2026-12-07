// The form allows 200 fields of up to 500 UTF-16 units. Even six-byte JSON
// escapes fit this bound with every field ID and the decision metadata.
export const maxSigningDecisionBytes = 640 * 1024;
export const maxSignerDecisionRequestBytes = maxSigningDecisionBytes + 1024;

export function signingDecisionFits(decision: unknown): boolean {
  const encoded = JSON.stringify(decision);
  return encoded !== undefined && new TextEncoder().encode(encoded).length <= maxSigningDecisionBytes;
}

// The server requires trusted network proof for an approval, not a refusal.
// Keep the refusal available when the dedicated relay is unavailable.
export function requiresSigningNetworkRelay(required: boolean | undefined, decision: unknown): boolean {
  return required === true && typeof decision === "object" && decision !== null &&
    "intent" in decision && decision.intent === "approve";
}
