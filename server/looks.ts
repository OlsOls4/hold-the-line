import { canonicalPaymentAction, hashActionText } from "../src/shared/confirmation";
import type { PaymentAction } from "../src/shared/types";

interface OpenLook extends PaymentAction
{
  hash: string;
  used: boolean;
}

const OPEN_LOOKS = new Map<string, OpenLook>();

/**
 * @brief Open a hash-bound last look for a specific payee, amount, account and nonce.
 * @param fields Payee, amount and account shown in the mock-up
 */
export async function openPaymentLook(fields: {
  payee: string;
  amount: string;
  account: string;
}): Promise<PaymentAction & { hash: string }>
{
  const action: PaymentAction = {
    payee: fields.payee.trim(),
    amount: fields.amount.trim(),
    account: fields.account.trim(),
    nonce: crypto.randomUUID(),
    openedAt: new Date().toISOString(),
  };
  const hash = await hashActionText(canonicalPaymentAction(action));
  OPEN_LOOKS.set(action.nonce, { ...action, hash, used: false });
  return { ...action, hash };
}

/**
 * @brief Confirm a last look only if the specific action still matches and the nonce is unused.
 * @param action Payment look fields from the browser
 */
export async function confirmPaymentLook(action: PaymentAction): Promise<{ ok: boolean; message: string }>
{
  const open = OPEN_LOOKS.get(action.nonce);
  if (!open)
  {
    return { ok: false, message: "That last look is unknown or has expired." };
  }
  if (open.used)
  {
    return { ok: false, message: "That last look was already used." };
  }
  const currentHash = await hashActionText(canonicalPaymentAction(action));
  if (
    open.hash !== currentHash ||
    open.payee !== action.payee.trim() ||
    open.amount !== action.amount.trim() ||
    open.account !== action.account.trim() ||
    open.openedAt !== action.openedAt
  )
  {
    return { ok: false, message: "The payee, amount, account or nonce changed. Nothing was confirmed." };
  }
  open.used = true;
  OPEN_LOOKS.set(action.nonce, open);
  return { ok: true, message: "Stopped. Hang up, then call 159 yourself. No money was sent. This was a mock-up." };
}

/**
 * @brief Clear open looks. Used by tests.
 */
export function resetPaymentLooks(): void
{
  OPEN_LOOKS.clear();
}
