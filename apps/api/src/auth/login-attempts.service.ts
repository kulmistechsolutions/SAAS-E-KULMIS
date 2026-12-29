import { HttpException, HttpStatus, Injectable } from "@nestjs/common";

const WINDOW_MS = 15 * 60_000;
/** Wrong passwords for one account from one address before it must wait. */
export const PER_ADDRESS = 10;
/**
 * The same account from every address together. Higher, so that somebody who
 * keeps failing from elsewhere cannot easily shut the real owner out.
 */
export const PER_ACCOUNT = 50;
/** Stops the memory growing without end under a flood of made-up usernames. */
const MAX_KEYS = 50_000;

/**
 * Stops one account's password from being guessed.
 *
 * The rate limit counts requests from an address, so it allowed ten guesses a
 * minute, all day, against a single account. This counts wrong passwords
 * against the account itself. A right password clears the count, and nothing
 * is written anywhere: after fifteen quiet minutes the account is as it was.
 */
@Injectable()
export class LoginAttemptsService {
  private readonly failures = new Map<string, number[]>();

  /** Refuses the attempt when the account has had too many wrong passwords. */
  assertAllowed(account: string, ip: string | null | undefined): void {
    const now = Date.now();
    const wait = Math.max(
      this.waitFor(this.addressKey(account, ip), PER_ADDRESS, now),
      this.waitFor(this.accountKey(account), PER_ACCOUNT, now),
    );
    if (wait <= 0) return;
    const minutes = Math.ceil(wait / 60_000);
    throw new HttpException(
      `Too many wrong passwords for this account. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  failed(account: string, ip: string | null | undefined): void {
    const now = Date.now();
    if (this.failures.size >= MAX_KEYS) this.sweep(now);
    for (const key of [this.addressKey(account, ip), this.accountKey(account)]) {
      this.failures.set(key, [...this.recent(key, now), now].slice(-PER_ACCOUNT));
    }
  }

  succeeded(account: string, ip: string | null | undefined): void {
    this.failures.delete(this.addressKey(account, ip));
    this.failures.delete(this.accountKey(account));
  }

  private waitFor(key: string, limit: number, now: number): number {
    const recent = this.recent(key, now);
    if (recent.length < limit) return 0;
    // Open again once enough of the old ones have aged out.
    return recent[recent.length - limit]! + WINDOW_MS - now;
  }

  private recent(key: string, now: number): number[] {
    return (this.failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  }

  private sweep(now: number): void {
    for (const key of this.failures.keys()) {
      if (this.recent(key, now).length === 0) this.failures.delete(key);
    }
    // Still full: drop the oldest entries rather than stop counting.
    for (const key of this.failures.keys()) {
      if (this.failures.size < MAX_KEYS) break;
      this.failures.delete(key);
    }
  }

  private accountKey(account: string): string {
    return account.trim().toLowerCase();
  }

  private addressKey(account: string, ip: string | null | undefined): string {
    return `${this.accountKey(account)}|${ip ?? "unknown"}`;
  }
}
