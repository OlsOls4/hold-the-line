import type { BoundConfirmation, PaymentAction } from "./types";

/**
 * @brief Build the canonical action string for a specific payment look.
 * @param action Payee, amount, account, nonce and open time
 */
export function canonicalPaymentAction(action: PaymentAction): string
{
  return [
    `payee=${action.payee.trim()}`,
    `amount=${action.amount.trim()}`,
    `account=${action.account.trim()}`,
    `nonce=${action.nonce.trim()}`,
    `openedAt=${action.openedAt.trim()}`,
  ].join("|");
}

/**
 * @brief Hash the exact action text with SHA-256.
 * @param actionText Exact wording shown to the user
 */
export async function hashActionText(actionText: string): Promise<string>
{
  const bytes = new TextEncoder().encode(actionText);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return bufferToHex(digest);
}

/**
 * @brief Bind a confirmation to the hash of the exact action text.
 * @param actionText Exact wording the user confirmed
 * @param nonce Single-use nonce bound to this look
 */
export async function bindConfirmation(actionText: string, nonce = ""): Promise<BoundConfirmation>
{
  const hash = await hashActionText(actionText);
  return {
    actionText,
    hash,
    confirmedAt: new Date().toISOString(),
    nonce,
  };
}

/**
 * @brief Bind a confirmation to a specific payee, amount, account and nonce.
 * @param action Payment look fields
 */
export async function bindPaymentAction(action: PaymentAction): Promise<BoundConfirmation>
{
  return bindConfirmation(canonicalPaymentAction(action), action.nonce);
}

/**
 * @brief Check that a confirmation still matches the exact action text.
 * @param confirmation Previously bound confirmation
 * @param currentActionText Text currently shown
 */
export async function confirmationMatches(
  confirmation: BoundConfirmation,
  currentActionText: string,
): Promise<boolean>
{
  if (confirmation.actionText !== currentActionText)
  {
    return false;
  }
  const currentHash = await hashActionText(currentActionText);
  return timingSafeEqual(confirmation.hash, currentHash);
}

/**
 * @brief Check that a confirmation still matches the current payment look.
 * @param confirmation Previously bound confirmation
 * @param action Current payment look
 */
export async function paymentActionMatches(
  confirmation: BoundConfirmation,
  action: PaymentAction,
): Promise<boolean>
{
  if (confirmation.nonce !== action.nonce)
  {
    return false;
  }
  return confirmationMatches(confirmation, canonicalPaymentAction(action));
}

/**
 * @brief Convert a digest buffer to lowercase hex.
 * @param buffer SHA-256 digest
 */
function bufferToHex(buffer: ArrayBuffer): string
{
  return [...new Uint8Array(buffer)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * @brief Compare two hex strings without leaking length via early exit on content.
 * @param left First hash
 * @param right Second hash
 */
function timingSafeEqual(left: string, right: string): boolean
{
  if (left.length !== right.length)
  {
    return false;
  }
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1)
  {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}
