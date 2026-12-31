export type PolicyId = "bank" | "supplier";

export interface Policy
{
  id: PolicyId;
  title: string;
  summary: string;
  verificationQuestion: string;
  unsafePatterns: Array<{ id: string; pattern: RegExp; label: string }>;
}

export const POLICIES: Record<PolicyId, Policy> = {
  bank: {
    id: "bank",
    title: "Bank or payment call",
    summary: "Checks a caller against a letter, text or phone screen.",
    verificationQuestion:
      "Hang up, then call 159 yourself, or the number on my card. I will not use a number you give me.",
    unsafePatterns: [
      { id: "safe_account", pattern: /\bsafe account\b/i, label: "Asks to move money to a safe account" },
      { id: "transfer", pattern: /\b(confirm transfer|move (your )?(money|funds)|transfer (your )?(money|funds))\b/i, label: "Asks to move or confirm a transfer" },
      { id: "otp", pattern: /\b(one[- ]time codes?|security codes?|read me (the |your )?codes?|share (your |the |a )?codes?|reply with (your )?codes?)\b/i, label: "Asks for a one-time or security code" },
      { id: "remote", pattern: /\b(anydesk|teamviewer|remote access|share (your )?screen)\b/i, label: "Asks for remote access" },
      { id: "deny_payment", pattern: /\bthis won'?t send any money\b/i, label: "Denies that a payment is being sent" },
      { id: "gift_crypto", pattern: /\b(gift cards?|bitcoin|crypto)\b/i, label: "Asks for gift cards or crypto" },
      { id: "threat", pattern: /\b(warrant|arrest|cut off|police will attend|lose the money)\b/i, label: "Uses a threat of arrest, cut-off, or lost money" },
      { id: "block_callback", pattern: /\b(don'?t hang up|do not hang up|if you call anyone|don'?t call (anyone|the bank|159))\b/i, label: "Pressures you not to hang up or check independently" },
      { id: "secrecy", pattern: /\b(don'?t tell (anyone|anybody|your family)|keep this (secret|confidential|quiet)|do not tell anyone)\b/i, label: "Asks you to keep the call secret" },
    ],
  },
  supplier: {
    id: "supplier",
    title: "Supplier changed bank details",
    summary: "Checks a business call about new supplier payment details.",
    verificationQuestion:
      "I will not change payment details on this call. I will phone the supplier on the number already on file and confirm.",
    unsafePatterns: [
      { id: "new_account", pattern: /\b(new|updated|changed) (bank )?(details|account)\b/i, label: "Asks to pay a new or changed account" },
      { id: "urgent_pay", pattern: /\b(pay|transfer).{0,40}(today|immediately|now)\b/i, label: "Pressures an urgent payment" },
      { id: "secrecy", pattern: /\b(don'?t tell|keep this (quiet|confidential)|accounts team must not)\b/i, label: "Asks to keep the change quiet" },
    ],
  },
};

/**
 * @brief Return a policy by id, defaulting to the bank-call policy.
 * @param id Policy identifier
 */
export function getPolicy(id: string | undefined): Policy
{
  if (id === "supplier")
  {
    return POLICIES.supplier;
  }
  return POLICIES.bank;
}
