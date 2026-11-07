# Brain Dump chat interface — 31 October 2026

Implemented for the native Brain Dump view. The existing ACC server at port 8012
was checked to serve the exact updated public assets; no restart was performed.
Refresh an existing browser tab to load them. Other conversation renderers keep
their existing layout unless `chatLayout` is explicitly requested.

- One viewport-height message feed; the composer remains outside that scroller.
- Compact header, growing draft field, Speak button and Send arrow.
- Enter sends; Shift+Enter inserts a newline. IME composition and pending/uncertain
  reply states cannot trigger a second submission through the keyboard shortcut.
- Initial opening/Send follows the latest messages. Reading older messages retains
  the scroll position, with an explicit Latest messages button.
- New draft words remain editable while a reply is pending and survive rendering,
  navigation/recovery failures and a browser refresh using the existing owner scope.
- Existing context, consent/revocation, discovery, speech privacy, POSTS and LEARN
  controls remain in the optional Context and tools panel. No source grants changed.
- Success notices use neutral styling; usage failures identify the subscription
  allowance. A fresh available status clears a resolved limit warning without
  preparing or resending the draft.

Changed runtime assets: `src/static/brain-dump.js`,
`src/static/native-brain-dump.js`, `src/static/conversation-scroll.js`,
`src/static/styles.css`. Focused checks: **26 Node regressions passed** across
`tests/test_native_runtime.js` and `tests/test_chat_layout.js`.

A loopback-only preview used synthetic messages, no databases, credentials or AI
requests. Its narrow viewport was visually checked. A follow-up browser inspection
and screenshot save could not complete because the automatic approval service
disconnected/timed out; no further visual verification is claimed.

## Usage incident

ACC's cached subscription status still reported a reached limit with a stale
observation from 10:09 UTC. The supported account metadata showed a new available
window. One explicit ACC metadata refresh at 10:32 UTC (16:02 IST) returned ready,
limit_reached=false, 98% remaining in the five-hour window and 84% weekly.
These are dated observations, not a continuing balance guarantee. No user draft
was submitted and no model request or purchase was made.

ACC currently uses the Codex app-server with ChatGPT sign-in; this consumes
Codex/ChatGPT Work allowance. OpenAI's direct Use your ChatGPT plan integration
also draws on that included budget, not a separate unlimited allowance:
https://learn.chatgpt.com/docs/sign-in-with-chatgpt

## Activation record

The broader Python/source-inspection reliability release was subsequently
activated using the regenerated r4 package and the founder-approved single
guarded restart. It includes these authorized frontend dependencies. The
historical r3 package remains historical; its digest must not be reused against
changed assets. All four database files and their schemas, identities and ACLs
were unchanged, original receipts and backups were preserved, and all ten spent
requests remained counted. Only new versioned receipt/policy copies were installed.
See `docs/daily-context-reliability-2026-10-31.md` for activation evidence and the
remaining real-use verification boundary. No AI test message was submitted.
