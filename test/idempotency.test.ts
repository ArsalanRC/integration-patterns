import { describe, it, expect, vi } from "vitest";
import {
  withIdempotency,
  MemoryIdempotencyStore,
  DuplicateInFlightError,
} from "../src/index.js";
import type { IdempotencyStore } from "../src/index.js";

/** Clock we control, so stale-claim behaviour is testable without waiting. */
function fakeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("withIdempotency", () => {
  it("runs the handler on first delivery and returns its result", async () => {
    const store = new MemoryIdempotencyStore<string>();
    const handler = vi.fn().mockResolvedValue("shipped");

    await expect(withIdempotency(store, "evt-1", handler)).resolves.toBe("shipped");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("returns the stored result on redelivery without running the handler again", async () => {
    const store = new MemoryIdempotencyStore<string>();
    const handler = vi.fn().mockResolvedValue("shipped");

    await withIdempotency(store, "evt-1", handler);
    const second = await withIdempotency(store, "evt-1", handler);

    expect(second).toBe("shipped");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("keeps different keys independent", async () => {
    const store = new MemoryIdempotencyStore<string>();
    await withIdempotency(store, "a", async () => "one");
    await withIdempotency(store, "b", async () => "two");

    await expect(withIdempotency(store, "a", async () => "changed")).resolves.toBe("one");
    await expect(withIdempotency(store, "b", async () => "changed")).resolves.toBe("two");
  });

  it("rejects a concurrent delivery of the same key", async () => {
    const store = new MemoryIdempotencyStore<string>();
    let releaseHandler: (v: string) => void = () => {};
    const slow = new Promise<string>((r) => (releaseHandler = r));

    const first = withIdempotency(store, "evt-1", () => slow);
    await Promise.resolve(); // let the claim land

    await expect(withIdempotency(store, "evt-1", async () => "second")).rejects.toBeInstanceOf(
      DuplicateInFlightError
    );

    releaseHandler("first");
    await expect(first).resolves.toBe("first");
  });

  it("releases the claim when the handler throws, so a retry can retry", async () => {
    const store = new MemoryIdempotencyStore<string>();
    const handler = vi
      .fn()
      .mockRejectedValueOnce(new Error("carrier API down"))
      .mockResolvedValueOnce("shipped");

    await expect(withIdempotency(store, "evt-1", handler)).rejects.toThrow("carrier API down");
    // The critical assertion: a transient failure must not permanently swallow
    // the message by leaving the key marked done.
    await expect(withIdempotency(store, "evt-1", handler)).resolves.toBe("shipped");
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("does not take over a claim that is still fresh", async () => {
    const store = new MemoryIdempotencyStore<string>();
    const clock = fakeClock();
    await store.claim("evt-1", clock.now());

    clock.advance(60_000); // well inside the 5 minute default

    await expect(
      withIdempotency(store, "evt-1", async () => "taken", { now: clock.now })
    ).rejects.toBeInstanceOf(DuplicateInFlightError);
  });

  it("takes over a claim left behind by a dead worker", async () => {
    const store = new MemoryIdempotencyStore<string>();
    const clock = fakeClock();
    await store.claim("evt-1", clock.now());

    clock.advance(6 * 60_000); // past the 5 minute default

    await expect(
      withIdempotency(store, "evt-1", async () => "recovered", { now: clock.now })
    ).resolves.toBe("recovered");
  });

  it("honours a custom stale-claim window", async () => {
    const store = new MemoryIdempotencyStore<string>();
    const clock = fakeClock();
    await store.claim("evt-1", clock.now());
    clock.advance(2_000);

    await expect(
      withIdempotency(store, "evt-1", async () => "recovered", {
        now: clock.now,
        staleClaimMs: 1_000,
      })
    ).resolves.toBe("recovered");
  });

  it("returns the completed result if another worker finished during takeover", async () => {
    const store = new MemoryIdempotencyStore<string>();
    const clock = fakeClock();
    await store.claim("evt-1", clock.now());
    clock.advance(10 * 60_000);

    // Race the reclaim: the instant we release the stale claim, a rival
    // completes the key. We must return their result, not run our own handler.
    const racing: IdempotencyStore<string> = {
      claim: (k, n) => store.claim(k, n),
      complete: (k, r) => store.complete(k, r),
      get: (k) => store.get(k),
      release: async (k) => {
        await store.release(k);
        await store.claim(k, clock.now());
        await store.complete(k, "rival-result");
      },
    };

    const handler = vi.fn().mockResolvedValue("ours");
    await expect(
      withIdempotency(racing, "evt-1", handler, { now: clock.now })
    ).resolves.toBe("rival-result");
    expect(handler).not.toHaveBeenCalled();
  });

  it("stores falsy results without re-running the handler", async () => {
    const store = new MemoryIdempotencyStore<number>();
    const handler = vi.fn().mockResolvedValue(0);

    await withIdempotency(store, "evt-1", handler);
    await expect(withIdempotency(store, "evt-1", handler)).resolves.toBe(0);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
