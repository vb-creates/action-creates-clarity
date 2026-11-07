# TODAY business action loop — implemented, not activated

The founder approved the product change after a read-only assessment. This work
connects goal/context → one suggested action → explicit approval/edit → durable
reviewed wording → recall on return. It does not change or retest the completed
ACC/Codex development handoff.

TODAY's structured reply can carry an optional `business_action` with bounded
action/reason and one or two exact supplied user-source quotes. It is separate
from personal discoveries. The recommendation and grounded provenance are saved
with the assistant response's existing diagnostic metadata. Generating or opening
a recommendation creates no business contribution or approval.

The native conversation displays Approve this action, editable wording and
Dismiss. Only an explicit click writes to the existing `project_contributions`
and `project_contribution_reviews` tables. Submit and review share one SQLite
transaction. Deterministic identity, proposal digest, optimistic revision and
exact source checks make duplicate delivery idempotent and reject stale edits.
No new tables, initializer, migration, provider or connector scope is introduced.

First-party records use source kind `acc_today`, source `today`, owner-local
project `today-business-<owner>`, and actual conversation/assistant-turn IDs.
They are not labelled Codex/Gita contributions. Existing connector filtering and
expiry remain unchanged. The action API requires the selected native owner and
its existing installed project-context storage and `project_context_write` scope.

The latest accepted first-party action is displayed with approval date/revision
and a link to its source conversation. Exact reviewed wording and provenance are
included in subsequent same-owner TODAY requests, including short follow-ups or
new conversations without keyword overlap. Approval is neither execution nor
completion. Prepared context is revalidated at send and save, including inside
the reply writer fence; a review during generation cannot save stale context as
if it were current. Nothing automatically accepts, executes, publishes or contacts.

Focused offline verification: seven new Python checks passed through the guarded
rehearsal runner, including actual owner-routed HTTP approval/reopen, wrong-owner/
manifest/Origin denial, source grounding, rollback, duplicates, edited wording,
short follow-up recall and invalidation of a prepared request after approval.
Two new JavaScript/controller checks passed for explicit edited approval, pending
double-click protection, escaped text, reopening and dismissal without inference.
Only disposable synthetic databases and fake model transport were used. Existing
accepted suites were not repeated. No real browser visual or model-quality test
is claimed.

No production data, controls, permissions, receipts, allowances or running services
were modified. Backend activation and code-pin/receipt review are separate future
approval steps. Existing static files may be served immediately, but the controls
require the new backend's `business_actions` response field and remain absent on
the old service. Do not restart the guarded host against stale code receipts.

Founder acceptance after activation: state a real business goal, receive one
recommendation, edit and approve it, close/reopen ACC, then ask “What next?” The
exact edited wording, review date and source must return as an approved decision,
without a duplicate row or invented completion. Model usefulness and genuine
durability through this founder exercise remain unverified until performed.
