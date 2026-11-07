# Chat continuity and everyday controls — 31 October 2026

Prepared code; backend activation is pending. This dated report does not claim a real AI test.

The founder-supplied ACC transcript demonstrates that ACC restated the founder's existing goal,
then asked broad intake questions already answered by that goal. The native prompt still favored
reflective journaling and bounded keyword recall could omit earlier direction. TODAY now explicitly
uses known goals and previous answers to propose practical next actions, with a question only for
a blocking unknown. Original user direction remains dated, attributed evidence, not an inferred
profile, execution authority or a claim that all goals/history are available. Retrieval retains up
to two relevant user-stated direction candidates inside the existing eight-item/byte ceilings;
short follow-ups can retain the last two user topics. Explicit topic changes do not inherit them.
Specific project questions no longer use broad overview fallback to pull unrelated goals.

Copy uses the exact saved response text, with clipboard failure feedback. Image input supports
picker, paste and drop, up to three user-selected PNG/JPEG screenshots. Browser processing creates
reviewable resized JPEG copies, at most 1920 pixels on the longest edge and 128 KiB per image.
Draft images stay in owner-scoped browser storage; they are saved atomically with the exact user
words in the existing conversation turn metadata only on Send. Existing tables/schema and old
turns are unchanged. No new database or attachment directory. Image-only messages still need a
written question. Resized copies, not original image files, are retained; fine text may need a crop.
Images are not silently recalled from earlier messages: the current user turn's selected images
are reused only for an explicit retry of that saved turn. Invalid types, URLs, paths and oversized
payloads fail closed. The exact request hash binds the images. Screenshot transmission requires
an explicit version-4 subscription grant; old policies stay text-only. Images use included
subscription allowance, with no API-key fallback or purchases.

Live answer previews use only agent-message reply deltas, not reasoning or insight fields. They
are visible only for the selected owner's active sent ticket and exact conversation/hash. A preview
is labelled generating, is not saved, and clears on failure/completion. Only the fully validated
answer enters native storage. While a user-initiated request is active, a one-second local status
check retrieves this preview; no idle polling, source refresh, model call or automatic retry is
introduced by these reads. An elapsed phase timer distinguishes context retrieval from generation.
Preparation/generation timings are recorded for future diagnosis. Context/network/model latency
remains; no end-to-end speed claim has been verified. No source freshness or permissions were
weakened. The known missing-runtime error now returns a controlled permission error rather than
closing HTTP without a response.

Verification: 36 existing subscription regressions, 7 new image/preview regressions, 4 new
continuity regressions and 24 affected daily-context regressions passed (71 distinct Python tests),
plus 28 frontend regressions. All inference and connected-source transports were synthetic.
An initial restricted-sandbox run failed on temporary-directory/socket permissions; the final
HTTP tests used disposable workspace stores outside that restriction. No production database,
credential or real provider was used in tests. No real vision response, production streaming,
model compliance with the improved prompt, or visual browser QA is claimed.

Activation must preserve current data and complete allowance state, retain the private pinned
Codex runtime, create versioned receipt/manifest/policy copies, rebind existing source policies and
the same two hooks without expanding source scope/expiry, and enable selected-image transmission
for native-later only. It needs one separately approved guarded restart, with no active request.
No model test will be submitted for the founder. Original receipts/configurations/backups remain.
