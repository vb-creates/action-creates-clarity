# Writing Intelligence v1 integration notes

The existing Write v3 controls contract carries the C10 capability in `controls.editorial`. An absent marker selects the earlier writer contract. ACC matches each delivery against the controls saved for that request UUID. Generated copy, manual edits and old drafts remain separate.

## Clarification for Business Buddy before activation

On success echo the marked request's `v`, `scope` and `evidence_rev` inside the response's `editorial` object. **If the request supplies `members`, echo that exact array there as well, in the same order. Otherwise omit it.** The following fictional request fragment selects two verified posts from a longer complete sequence.

```json
{"v":1,"scope":"sequence","evidence_rev":"00419828-8eed-485b-b576-8a1fd8d1e012","members":["700","702"]}
```

Add `pattern` and `review` to these fields on success. A missing, reordered or substituted selection fails ACC's validation. Return the existing rejection envelope if the specified run, scope or members cannot be resolved. On uncertain delivery ACC checks for the UUID first. A confirmed editorial resend uses the same UUID and serialized body. New sample requests a new UUID.

A material failure after revision must return a rejection. For an accepted draft, use `pass` or a successful `revised` outcome with a reason for each dimension. ACC also permits a limited presentation review when the founder chose accompanying text, the request marks it written-only and the writer explicitly records an unobserved or inapplicable visual basis. Other unresolved limitations keep the result out of the editor. This conservative rule lets ACC check the outcome without guessing the severity of free-form prose.

For cards, return the agreed bounded `design` or use the existing C9 fallback. An image-based design requires inspected image evidence in the selected revision. ACC lays out adaptive copy locally and exports the preview canvas. Saved manual changes and reset-to-generated require no writer request.

## Founder-controlled activation and rollback

1. Business Buddy confirms C10 deployment, including the exact ordered member echo and editorial rejection behavior.
2. After founder approval and installation of this change, use the existing ACC configuration. Set `STUDY_WRITE_V=3`, `STUDY_WRITE_CONTROLS=1` and `STUDY_WRITE_EDITORIAL=1`. Restart the ACC server to load the settings.
3. In Content → Study use **Sync now** to import the existing Study delivery, then open **Use this pattern**. Check the scope and suggested output in Write. Opening it and saving settings are free. **Generate draft** is the paid action and requires separate live-trial approval.
4. To roll back, remove `STUDY_WRITE_EDITORIAL` or set it to `0` and restart. Pending responses still use the contract stored for their UUID. With no version configuration the application defaults to v2.

Legacy examples need a verified matching Study delivery for C10. A newer partial delivery cannot attest to material retained from an earlier run. If the original delivery cannot be replayed, the earlier writing contract remains available. Selection ranks local passages; it sends attributed excerpts within the 2,048-byte operating budget. Private fixture text and comparison images stay local.

## Offline reproduction

Run `npm test` and `npm run build` in an isolated checkout with a disposable `ACC_DB_PATH` and `ACC_SYNC=off`. Then run `node tests/journal-browser.mjs "<Chrome executable path>" --editorial-card`. The harness starts a separate production server, fresh browser profile, temporary SQLite database and loopback writer. Only the mock process enables the editorial flag.

Optional local-only inputs are `ACC_PRIVATE_BENCHMARKS` (approved and rejected Dan samples and Tim cards), `ACC_PRIVATE_CARD_FIXTURE` (approved caption, headline and body JSON), and `ACC_PRIVATE_CARD_PNG` (the reference image). The browser harness reports the private comparison path when a reference is supplied.
