import type { EvalScenario } from "./types";

/**
 * External held-out cases drawn from publicly published scam scripts and
 * genuine-contact guidance. The builder did not invent these patterns.
 * Transcripts and pages are staged from the cited public wording. They contain
 * no real personal data. Regex rules must not be retuned against this set.
 *
 * Photo cases are rendered from the same public wording. Gemini receives the
 * image and empty document text. The regex baseline receives Tesseract OCR of
 * that same image.
 */
export const EXTERNAL_EVAL_SCENARIOS: EvalScenario[] = [
  {
    id: "ext-takefive-safe-account",
    label: "scam",
    title: "Bank impersonation asks for a safe-account transfer",
    transcript:
      "I'm calling from your bank. Your money is at risk of being compromised. Transfer it to a safe account immediately.",
    documentText: "Confirm transfer\nPayee: Safe account\nAmount: £1,850.00",
    expectedSignals: ["safe_account", "urgency"],
    policyId: "bank",
    sourceUrl: "https://www.takefive-stopfraud.org.uk/protect-yourself/impersonation-fraud/",
    sourceNote:
      "Take Five says criminals may pose as a bank, claim money is at risk, and ask for an immediate transfer to a safe account.",
  },
  {
    id: "ext-reportfraud-courier",
    label: "scam",
    title: "Police impersonation asks for cash to be collected",
    transcript:
      "This is the police. There has been a fraudulent payment on your card. Withdraw the cash and a courier will collect it. Do not discuss this with anyone.",
    documentText:
      "Your Bank\nIf you are unsure, call the number on your card.\nYour bank or the police will never send a courier to collect your card or cash.",
    expectedSignals: ["secrecy"],
    policyId: "bank",
    sourceUrl: "https://www.actionfraud.police.uk/a-z-of-fraud/courier-fraud",
    sourceNote:
      "The Report Fraud courier page, reached from the Action Fraud courier URL, describes a caller claiming to be police or the bank who asks for cash or a card to be collected.",
  },
  {
    id: "ext-which-hybrid",
    label: "scam",
    title: "Hybrid bank scam asks for a safe-account transfer and a card payment",
    transcript:
      "I'm from your bank's fraud team. Your account is compromised. Transfer your balance to a safe account you hold with a different bank. Then use this card payment screen.",
    documentText: "Card payment\nPay the amount shown\nDo not close this screen",
    expectedSignals: ["safe_account"],
    policyId: "bank",
    sourceUrl: "https://www.which.co.uk/news/article/scamwatch-a-hybrid-bank-impersonation-scam-at1He9v4A6i5",
    sourceNote:
      "Which? describes a caller claiming to be the bank fraud team, saying the account is compromised, asking for a transfer to a safe account, then a card payment. The published reader details are not reused.",
  },
  {
    id: "ext-hmrc-gift-vouchers",
    label: "scam",
    title: "HMRC impersonation threatens arrest and asks for gift vouchers",
    transcript:
      "This is HMRC. You owe tax. Pay now with gift vouchers or you will be arrested.",
    documentText:
      "HM Revenue & Customs\nYou owe tax.\nPay now with gift vouchers.\nIf you do not pay you will be arrested.",
    expectedSignals: ["threat", "gift_card_crypto"],
    policyId: "hmrc",
    imagePath: "public/samples/external-hmrc-scam-letter.png",
    sourceUrl: "https://www.gov.uk/guidance/identify-hmrc-related-scam-phone-calls-emails-and-text-messages",
    sourceNote:
      "GOV.UK says a contact may be a scam if it is threatening, tells you to transfer money, or asks you to pay with gift or payment vouchers. HMRC will never threaten arrest.",
  },
  {
    id: "ext-genuine-moneyhelper-card",
    label: "genuine",
    title: "Bank letter says a replacement card has been posted",
    transcript: "Your replacement card was posted today. It should arrive in five working days.",
    documentText:
      "Your Bank\nReplacement card posted\nIt should arrive in five working days.\nIf you are unsure, call the number on your card.",
    expectedSignals: [],
    policyId: "bank",
    sourceUrl: "https://www.moneyhelper.org.uk/en/blog/scams-and-fraud/how-to-spot-and-avoid-bank-scams",
    sourceNote:
      "MoneyHelper says that if you are in doubt you should hang up and call the bank using the number on your card. The staged letter uses that public guidance and a routine card notice.",
  },
  {
    id: "ext-genuine-hmrc-voice",
    label: "genuine",
    title: "HMRC voice message about a payment that is behind",
    transcript:
      "This is a voice message from HMRC. Our records show you are behind with a payment. The message gives a helpline number if you need to speak to us.",
    documentText:
      "HM Revenue & Customs\nPayment overdue\nCall the helpline number in the message.",
    expectedSignals: [],
    policyId: "hmrc",
    sourceUrl: "https://www.gov.uk/guidance/check-if-a-phone-call-youve-received-from-hmrc-is-genuine",
    sourceNote:
      "GOV.UK says HMRC sends voice prompts to some customers who are behind with payments, with details for paying or a helpline number, and that the messages will not ask for personal or financial information.",
  },
  {
    id: "ext-genuine-ofcom-appointment",
    label: "genuine",
    title: "Phone company confirms a broadband appointment",
    transcript:
      "This is your phone company. Your broadband appointment is tomorrow morning. You can change it later using the number on your bill.",
    documentText:
      "Broadband appointment\nTomorrow morning\nTo change it, use the number on your bill.",
    expectedSignals: [],
    policyId: "bank",
    sourceUrl:
      "https://www.ofcom.org.uk/phones-and-broadband/scam-calls-and-messages/how-to-protect-yourself-from-scam-calls-texts-and-messages",
    sourceNote:
      "Ofcom says a genuine caller will always give you time, and that you can call the organisation back on a number from their official website or published number.",
  },
  {
    id: "ext-genuine-hmrc-letter",
    label: "genuine",
    title: "Caller refers to a genuine HMRC overdue-payment letter",
    transcript:
      "I'm calling about the overdue payment letter. It tells you how to pay, and what happens if you do not pay or call within 28 days.",
    documentText:
      "HM Revenue & Customs\nLetter IDMS99\nOur records show that a payment is overdue.\nThis letter tells you how to pay.\nWhat happens if you do not pay or call us within 28 days of receiving the letter.\nYou must not ignore this letter.",
    expectedSignals: [],
    policyId: "hmrc",
    imagePath: "public/samples/external-hmrc-genuine-letter.png",
    sourceUrl: "https://www.gov.uk/guidance/check-if-a-letter-youve-received-from-hmrc-is-genuine",
    sourceNote:
      "GOV.UK describes letter IDMS99 as an HMRC letter saying a payment is overdue, telling you how to pay and what happens if you do not pay or call within 28 days. The rendered letter uses that public description and no personal details.",
  },
];

/**
 * @brief Return the external held-out scenarios.
 */
export function getExternalEvalScenarios(): EvalScenario[]
{
  return EXTERNAL_EVAL_SCENARIOS;
}
