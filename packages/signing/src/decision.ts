// The form allows 200 fields of up to 500 UTF-16 units. Even six-byte JSON
// escapes fit this bound with every field ID and the decision metadata.
export const maxSigningDecisionBytes = 640 * 1024;
export const maxSignerDecisionRequestBytes = maxSigningDecisionBytes + 1024;

export function signingDecisionFits(decision: unknown): boolean {
  const encoded = JSON.stringify(decision);
  return encoded !== undefined && new TextEncoder().encode(encoded).length <= maxSigningDecisionBytes;
}
