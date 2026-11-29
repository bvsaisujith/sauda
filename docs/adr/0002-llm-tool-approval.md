# ADR 0002: The LLM proposes, the owner approves

Status: Accepted | Date: 2026-11-29 | Owner: Sai Sujith

## Context

The demo gate needs a shop owner to change a price or receive stock by speaking, in English or
one of 22 Indian languages. The obvious shortcut is to let the model call a function that writes
straight to the database: transcript in, row updated, done.

That shortcut is not acceptable for a shop's books:

- A speech transcript is the least reliable input in the product. A misheard "60" is a real
  price change, and a misheard item name is a change to the wrong item.
- A model can invent an item, a number or an id. Even with a good prompt, "the other rice" is
  ambiguous, and a model that guesses will sometimes guess wrong.
- Money and stock are append-only ledgers with audit history. An unreviewed write has no
  plausible owner intent behind it and cannot be defended in a dispute.
- The API is reachable from the web and the APK over the network, so any write path is a
  security surface, not just a UX detail.

## Decision

**The model may only return text or a tool request. Only an explicit owner approval may write.**

- `POST /agent/propose` runs a bounded loop (`AGENT_MAX_MODEL_CALLS`, 2 for the demo). Read
  tools (`search_items`, `get_stock`) run immediately and their structured result is fed back.
- Write tools (`set_item_price`, `receive_stock`) never run in the loop. They validate the
  arguments, read the current record, and store a `PENDING` proposal with the values the
  preview showed.
- `POST /proposals/:id/commit` is the only write path. It claims the row with a conditional
  update, re-reads the record and refuses with `preview-stale` if it changed since the preview,
  then runs the tool's `commit` through the same module services touch uses.
- `shopId` and `ownerId` come from the session. They are never model output and never appear in
  the tool schema.
- The registry contains no approve, commit or delete tool, so no prompt injection can reach one.
- The preview expires after `AGENT_PROPOSAL_TTL_MS` (5 minutes) and can be cancelled.
- Tools are constructed with `createTools({ items, stock })`, typed only by those modules'
  `public.ts` exports, so the boundary rule holds and the tool tests run without a database.

### Alternatives considered

- **Direct write from the tool call.** Rejected: a misheard word becomes a silent ledger change,
  and there is no human intent recorded before the write.
- **Write immediately, offer an undo.** Rejected: the stock and bill ledgers are append-only and
  other records (balances, audit) already moved. Undo is a second write, not a restore.
- **Two-step prompt confirmation ("say yes").** Rejected: it is still the model deciding that a
  transcript said yes, and it has no record of what the owner saw.
- **Approval in the model's conversation history.** Rejected: the model would be the store of
  truth for a pending change. The proposal is a database row instead, so it survives a redeploy.
- **A separate proposals service with its own table per tool.** Rejected: one `Proposal` table
  with `tool`, `args` and `preview` keeps the lifecycle, expiry and idempotency in one place.

## Consequences

Positive:

- Every agent write has a preview the owner actually read and an audit entry with
  `source = VOICE`.
- A stale preview cannot overwrite a newer edit, and two taps on Approve produce one write.
- The model can be replaced, upgraded or swapped to another provider without touching the write
  path, because the proposal is data, not conversation state.
- Provider failures are contained: timeout is 504, rate limit is 429, protocol error is 502, and
  a missing key is 503. None of them leave a half-written record.

Costs:

- Two network calls per voice command (transcribe, then up to two model turns) and one approval
  tap. That is the price of the guarantee.
- A proposal can expire while the owner is reading it; the sheet then asks them to say it again.
- The commit is not yet a single transaction across the tool write and the proposal status
  update. A crash between them leaves `COMMITTING`, which the retry path treats as in-progress.
  The full transaction is tracked for V1.
- Proposal rows accumulate; the demo keeps them, and a retention policy is a later task.

## Follow-ups

- Wrap the tool commit and the proposal status update in one transaction (V1).
- Add tools for orders, payments and repacking as they land; each one gets the same two halves.
- Decide whether a queued approvals page (W7) is needed once more than one write type exists.
- Spoken read-back of the preview is a device feature and is not in the demo slice.
