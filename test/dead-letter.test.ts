import { describe, it, expect, vi } from "vitest";
import {
  withDeadLetter,
  replayDeadLetter,
  describeCause,
  retry,
  MemoryDeadLetterStore,
  DeadLetterWriteError,
  RetryExhaustedError,
  type DeadLetter,
  type DeadLetterStore,
} from "../src/index.js";

const clock = (t = 1_700_000_000_000) => () => t;

describe("withDeadLetter", () => {
  it("does nothing when the work succeeds", async () => {
    const store = new MemoryDeadLetterStore();
    await expect(withDeadLetter(async () => "ok", { store, payload: {} })).resolves.toBe("ok");
    expect(store.size).toBe(0);
  });

  it("records the failure and rethrows the original error", async () => {
    const store = new MemoryDeadLetterStore<{ id: string }>();
    const boom = new Error("schema rejected the payload");

    await expect(
      withDeadLetter(
        async () => {
          throw boom;
        },
        { store, payload: { id: "m-1" }, key: "m-1", attempts: 5, now: clock() }
      )
    ).rejects.toBe(boom);

    const [entry] = await store.list();
    expect(entry.key).toBe("m-1");
    expect(entry.payload).toEqual({ id: "m-1" });
    expect(entry.attempts).toBe(5);
    expect(entry.cause.message).toBe("schema rejected the payload");
    expect(entry.cause.name).toBe("Error");
  });

  /**
   * The reason the entry carries the error and not just the payload. Somebody
   * opening this queue is asking why, and a payload alone makes them reproduce
   * the failure to find out.
   */
  it("keeps enough to answer why without rerunning the message", async () => {
    const store = new MemoryDeadLetterStore();
    const failedAt = 1_699_999_000_000;
    const now = 1_700_000_000_000;

    await expect(
      withDeadLetter(
        async () => {
          throw new TypeError("expected an array");
        },
        { store, payload: "x", attempts: 3, firstFailedAt: failedAt, now: clock(now) }
      )
    ).rejects.toBeInstanceOf(TypeError);

    const [entry] = await store.list();
    expect(entry.cause.name).toBe("TypeError");
    expect(entry.attempts).toBe(3);
    expect(entry.firstFailedAt).toBe(failedAt);
    expect(entry.deadLetteredAt).toBe(now);
    expect(entry.cause.stack).toBeDefined();
  });

  /**
   * Plenty of code throws things that are not Errors. A store that assumed
   * otherwise would throw while recording a failure, which is the one moment it
   * must not.
   */
  it("survives a thrown value that is not an Error", async () => {
    const store = new MemoryDeadLetterStore();

    await expect(
      withDeadLetter(async () => Promise.reject("just a string"), { store, payload: 1 })
    ).rejects.toBe("just a string");

    const [entry] = await store.list();
    expect(entry.cause.name).toBe("string");
    expect(entry.cause.message).toBe("just a string");
  });

  /**
   * The worst outcome in the library, and the one worth a distinct type: the
   * message was not delivered and was not recorded, so it is nowhere. Swallowing
   * the store error here, or letting it replace the original, is how a message
   * disappears with nobody the wiser.
   */
  it("raises a distinct error carrying both causes when the store write fails", async () => {
    const deliveryFailure = new Error("connection reset");
    const writeFailure = new Error("dead letter table is gone");
    const brokenStore: DeadLetterStore = {
      add: async () => {
        throw writeFailure;
      },
      list: async () => [],
      get: async () => undefined,
      remove: async () => false,
    };

    const thrown = await withDeadLetter(
      async () => {
        throw deliveryFailure;
      },
      { store: brokenStore, payload: {} }
    ).catch((e) => e);

    expect(thrown).toBeInstanceOf(DeadLetterWriteError);
    expect(thrown.cause).toBe(deliveryFailure);
    expect(thrown.writeCause).toBe(writeFailure);
  });

  it("catches what retry finally gave up on", async () => {
    const store = new MemoryDeadLetterStore<string>();
    const fn = vi.fn().mockRejectedValue(new Error("503"));

    await expect(
      withDeadLetter(
        () => retry(fn, { attempts: 3, isRetryable: () => true, sleep: async () => {} }),
        { store, payload: "msg", attempts: 3 }
      )
    ).rejects.toBeInstanceOf(RetryExhaustedError);

    expect(fn).toHaveBeenCalledTimes(3);
    const [entry] = await store.list();
    expect(entry.cause.name).toBe("RetryExhaustedError");
    expect(entry.attempts).toBe(3);
  });
});

describe("replayDeadLetter", () => {
  it("hands the entry to the handler and removes it on success", async () => {
    const store = new MemoryDeadLetterStore<string>();
    const added = await store.add({
      payload: "msg",
      cause: { name: "Error", message: "nope" },
      attempts: 1,
      firstFailedAt: 1,
      deadLetteredAt: 1,
    });

    const seen: DeadLetter<string>[] = [];
    await expect(
      replayDeadLetter(store, added.id, async (e) => void seen.push(e))
    ).resolves.toBe(true);

    expect(seen[0].payload).toBe("msg");
    expect(store.size).toBe(0);
  });

  /** Nothing is lost by trying, which is what makes replay safe to attempt. */
  it("leaves the entry in place when the handler fails", async () => {
    const store = new MemoryDeadLetterStore<string>();
    const added = await store.add({
      payload: "msg",
      cause: { name: "Error", message: "nope" },
      attempts: 1,
      firstFailedAt: 1,
      deadLetteredAt: 1,
    });

    await expect(
      replayDeadLetter(store, added.id, async () => {
        throw new Error("still broken");
      })
    ).rejects.toThrow("still broken");

    expect(store.size).toBe(1);
    expect(await store.get(added.id)).toBeDefined();
  });

  it("reports false for an id that is not there", async () => {
    const store = new MemoryDeadLetterStore();
    await expect(replayDeadLetter(store, "nope", async () => {})).resolves.toBe(false);
  });
});

describe("MemoryDeadLetterStore", () => {
  it("lists oldest first and honours the limit", async () => {
    const store = new MemoryDeadLetterStore<number>();
    for (const [i, at] of [300, 100, 200].entries()) {
      await store.add({
        payload: i,
        cause: { name: "Error", message: "x" },
        attempts: 1,
        firstFailedAt: at,
        deadLetteredAt: at,
      });
    }

    expect((await store.list()).map((e) => e.deadLetteredAt)).toEqual([100, 200, 300]);
    expect(await store.list(2)).toHaveLength(2);
  });

  it("removes by id and reports whether anything went", async () => {
    const store = new MemoryDeadLetterStore();
    const added = await store.add({
      payload: null,
      cause: { name: "Error", message: "x" },
      attempts: 1,
      firstFailedAt: 1,
      deadLetteredAt: 1,
    });

    expect(await store.remove(added.id)).toBe(true);
    expect(await store.remove(added.id)).toBe(false);
  });
});

describe("describeCause", () => {
  it("keeps the class name so a replay can branch on it", () => {
    expect(describeCause(new RangeError("out")).name).toBe("RangeError");
  });

  it("flattens a non-Error rather than losing it", () => {
    expect(describeCause({ code: 42 })).toEqual({
      name: "object",
      message: "[object Object]",
    });
  });
});
