/** An order still waiting for the payer, or for WaafiPay's word on it. */
export const isWaiting = (status: string) => status === "PENDING" || status === "PROCESSING";

/**
 * Follow a payment that is still on somebody's phone. The server hears the
 * answer whether or not this page is open; this only asks what it heard.
 * Gives back the last thing it was told, which may still be "waiting".
 */
export async function followPayment<T extends { status: string; failureReason?: string | null }>(
  first: T,
  read: () => Promise<T>,
  stillWanted: () => boolean = () => true,
  forMs = 5 * 60 * 1000,
): Promise<T> {
  let latest = first;
  const until = Date.now() + forMs;
  // A reason on a waiting order means the server has stopped listening too.
  while (isWaiting(latest.status) && !latest.failureReason && Date.now() < until && stillWanted()) {
    await new Promise((r) => setTimeout(r, 4_000));
    latest = await read().catch(() => latest);
  }
  return latest;
}
