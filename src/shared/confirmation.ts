import type { BoundConfirmation } from "./types";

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
 */
export async function bindConfirmation(actionText: string): Promise<BoundConfirmation>
{
  const hash = await hashActionText(actionText);
  return {
    actionText,
    hash,
    confirmedAt: new Date().toISOString(),
  };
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
