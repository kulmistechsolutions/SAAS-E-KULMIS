import type { WaafiPurchaseResult } from "./waafi.client";

/**
 * Waiting for a person to approve a payment on their phone.
 *
 * WaafiPay keeps the purchase call open until the payer answers the PIN prompt.
 * We used to hang up after 45 seconds and write FAILED: whoever approved a
 * little later had paid, and their school stayed shut. The call now runs to
 * its end in the background; the browser is told "still waiting" and asks
 * again.
 */

/** How long the browser's own request waits before it is told to keep asking. */
export const ANSWER_NOW_MS = 40_000;

/** While a request may still be open on a phone, a second one is not sent. */
export const STILL_ON_PHONE_MS = 5 * 60 * 1000;

/** Nobody knows whether the money moved. Never the same thing as a refusal. */
export const NO_ANSWER = "No answer from WaafiPay";

/** What orders written before this distinction existed say for the same thing. */
export const NO_ANSWER_BEFORE = ["WaafiPay request timed out", "Payment order timed out."];

export const ALREADY_WAITING =
  "A payment request was already sent and is still waiting for an answer. Approve it on the phone. Please do not pay a second time; if nothing arrives, try again in 5 minutes.";

export const NOT_KNOWN_YET =
  "WaafiPay has not confirmed this payment yet. If the money has left your wallet, do not pay again: your payment is on record and will be checked.";

export function isUnanswered(r: Pick<WaafiPurchaseResult, "ok" | "errorCode">): boolean {
  return !r.ok && r.errorCode === "NO_ANSWER";
}

/** The work's result if it finishes in time; `null` if it is still running. */
export async function answerWithin<T>(work: Promise<T>, ms: number): Promise<{ value: T } | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([work.then((value) => ({ value })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Money has been taken, so a passing database fault must not lose the result. */
export async function keepTrying<T>(fn: () => Promise<T>, tries = 5, gapMs = 2_000): Promise<T> {
  for (let n = 1; ; n += 1) {
    try {
      return await fn();
    } catch (e) {
      // A refusal of our own (an HTTP exception) will say the same next time.
      const refused = typeof (e as { getStatus?: unknown })?.getStatus === "function";
      if (refused || n >= tries) throw e;
      await new Promise((r) => setTimeout(r, gapMs * n));
    }
  }
}
