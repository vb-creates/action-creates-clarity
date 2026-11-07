# LEARN owner-navigation fix — October 28

The native-owner selector unconditionally routed switches to `today`. Its first-selection deep-link list also omitted contextual LEARN, and the application router continued rendering after the explicit-owner gate returned false. No explicit fallback to native-early was found; same-manifest persistence is covered below rather than attributing the reported early-owner display to an unproven cause.

## Bounded correction

- Keep `learn`, `learn/context` and reading entry routes when switching owners.
- Preserve the requested LEARN deep link on the first explicit owner selection.
- When switching between already-selected owners, return to the appropriate LEARN entry instead of carrying an activity/source ID into a different store.
- Stop route rendering while an explicit owner selection is still required.
- Retain existing manifest-bound browser persistence, request owner/revision fencing and dirty/pending guards.

Changed application files: `src/static/storage-owners.js` and one line in `src/static/app.js`. Added `tests/test_learn_owner_navigation.js`. No database, permissions, receipts, provider configuration or server-process changes.

## Focused verification

Before the fix, five of six new regressions failed, reproducing the redirects and overwritten selection gate. After the fix:

- `node --test tests/test_learn_owner_navigation.js tests/test_storage_owners.js`: 15 passed, 0 failed.
- Both application JavaScript syntax checks passed.
- New tests run the actual owner selector, application API, refreshData and route functions with controlled in-memory API reads. They cover early-to-later switching from LEARN and contextual LEARN, return navigation, full browser-state recreation with the same manifest/storage, first selection and activity deep links, cross-owner ID isolation and unsaved-work blocking. They are not a claim of a founder browser acceptance session.
- Existing listener PID 33188 remains at 127.0.0.1:8012. GETs of only `/app.js` and `/storage-owners.js` returned HTTP 200, exact corrected-file hashes and `Cache-Control: no-store`. No private record endpoint was requested.
- Reversing only the described code edits reproduced the exact active receipt hashes, confirming that no other pinned application code changed in this task.

## Current application and approval boundary

The running server reads frontend assets directly from disk. A normal browser refresh loads the correction; no process restart, database change or receipt operation is needed for that browser update. Entry: http://127.0.0.1:8012/#learn/context. The explicit native-later selection remains required and is remembered only for the same approved owner manifest.

The two frontend hashes now differ from startup receipts. Any future guarded restart must first receive separately approved receipt repinning; the startup check must not be bypassed. No repinning or restart was performed here. All source data and existing owner scopes remain unchanged.


## Follow-up: founder browser failure and live application verification

The first correction was incomplete: it preserved `learn` instead of entering `learn/context`, and the sidebar still targeted the legacy LEARN history page. Refreshing an existing `today` URL preserves Today; owner persistence alone does not recover an earlier LEARN intention. The latest server's LEARN-to-Today redirect could not be reproduced from a freshly loaded contextual page. Access to the founder's original Chrome window timed out, so stale in-memory JavaScript in that specific tab is not established or ruled out.

Verified directly against running PID 33188: index.html, app.js and storage-owners.js were HTTP 200, exact integrated-file matches, Cache-Control no-store; the HTML loads the expected two scripts. No server path mismatch was found.

Narrow follow-up: switching owners from `learn` now enters `learn/context`. After capabilities load, the sidebar links directly to contextual LEARN only where contextual storage/write access is enabled; other owners retain the history link and existing permission boundary. Normal Today routing remains available.

Actual running application checks, using only navigation and owner selection (no records created/edited):
- From Today with native-later, the Learn sidebar opens `#learn/context`.
- From the legacy `#learn` page with early selected, selecting later opens `#learn/context` directly.
- Switching to early shows the existing activation/access boundary.
- Refreshing contextual LEARN preserves `#learn/context` and `native-later`.

The real in-app browser is left at the corrected contextual LEARN page. No new preview/server, database access through scripts, receipt changes or process restart occurred. A screenshot was captured through browser automation. This is technical live-navigation verification, not a new founder product acceptance claim.

Only the two directly affected entry-route regressions and JavaScript syntax checks were run for this follow-up; the earlier suite was not repeated. Code pin refresh remains separately approved work before any future guarded restart. Current static assets are served directly by the existing process, so a browser reload applies this frontend correction without that operation.
