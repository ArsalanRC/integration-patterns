-- Postgres implementation of IdempotencyStore.
--
-- The whole pattern rests on one property: two workers must never both be told
-- they won the same key. Everything else here is bookkeeping.

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key         text        PRIMARY KEY,
  state       text        NOT NULL CHECK (state IN ('in_flight', 'done')),
  result      jsonb,
  claimed_at  timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,

  -- A key cannot be done without a result, and cannot be in flight with one.
  -- Pushing this into the schema means a buggy worker fails loudly at write
  -- time instead of quietly returning NULL to every later delivery.
  CONSTRAINT result_matches_state CHECK (
    (state = 'done'      AND completed_at IS NOT NULL) OR
    (state = 'in_flight' AND result IS NULL AND completed_at IS NULL)
  )
);

-- Reaping stale claims scans by age, so index it.
CREATE INDEX IF NOT EXISTS idempotency_keys_claimed_at_idx
  ON idempotency_keys (claimed_at)
  WHERE state = 'in_flight';


-- claim() ---------------------------------------------------------------------
--
-- ON CONFLICT DO NOTHING is what makes this atomic. The obvious alternative,
-- SELECT then INSERT, has a window between the two statements where a second
-- worker reads "not present" and both insert. Under normal load you may never
-- see it. Under a redelivery storm, which is exactly when idempotency matters,
-- you will.
--
-- Returns a row when this caller won the claim, and no rows when it did not.

INSERT INTO idempotency_keys (key, state, claimed_at)
VALUES ($1, 'in_flight', now())
ON CONFLICT (key) DO NOTHING
RETURNING key;

-- If that returned nothing, read the existing record to decide what to do:
--   state = 'done'      -> return result, do not re-run the handler
--   state = 'in_flight' -> someone else holds it, reply 409
SELECT key, state, result, claimed_at FROM idempotency_keys WHERE key = $1;


-- complete() ------------------------------------------------------------------
--
-- Commit this in the SAME transaction as the work it describes. Committing the
-- side effect and the key separately reopens the exact gap the pattern closes:
-- crash between the two and you either replay a completed effect or drop an
-- unrecorded one.

UPDATE idempotency_keys
   SET state = 'done', result = $2, completed_at = now()
 WHERE key = $1;


-- release() -------------------------------------------------------------------
--
-- Called when the handler failed. Deleting rather than marking failed keeps the
-- retry path trivial: the next delivery simply claims a free key.

DELETE FROM idempotency_keys WHERE key = $1 AND state = 'in_flight';


-- Reaping ---------------------------------------------------------------------
--
-- Crash-recovery valve for claims whose worker died. Set the interval longer
-- than your slowest legitimate handler; too short and you reintroduce the
-- double-processing you are preventing.

DELETE FROM idempotency_keys
 WHERE state = 'in_flight'
   AND claimed_at < now() - interval '5 minutes';

-- Retention. Completed keys are only needed for as long as a sender might
-- still redeliver. Check your senders' retry windows before shortening this.

DELETE FROM idempotency_keys
 WHERE state = 'done'
   AND completed_at < now() - interval '30 days';
