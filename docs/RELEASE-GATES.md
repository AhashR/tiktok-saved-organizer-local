# Production release gates

The repository starts as a review-only development preview. Passing unit tests or synthetic model smoke tests does not establish real TikTok compatibility or classification accuracy.

## Required before native automatic placement
- Current applicable TikTok terms, browser-store rules and lawful integration reviewed. No circumvention of rate limits, authentication, challenges or access restrictions.
- Independently verify account identification, exact favorite import, full native collection list pagination and each collection's membership count on consented test accounts, including photo posts.
- Resolve every inventory mismatch (never invent a missing identity). Verify privacy and no outgoing inference traffic.
- Validate one native addition at a time on explicitly authorized test videos, preserve before-state and journal, independently verify all after-state members, stop on ambiguous delivery. No moves, removals, favorites changes or bulk POSTs.
- Independent held-out data with grouped duplicates/creators, calibrated confidence at least 0.90, accepted precision at least 95%, sufficient test sample, per-class evidence. Coverage is reported separately. New accounts are review-only by default.
- Browser/device tests for Chrome, Edge and Brave; Windows, macOS and Linux; CPU and WebGPU; missing metadata; media decoding failures; multiple accounts; paused and interrupted jobs; storage recovery.
- Verify model licenses, complete dependency notices, software bill of materials, audit and data deletion workflow.
- Submit signed/store distribution through official channels only. Public GitHub source alone is not Chrome Web Store approval.

## Current known limitations
- Automatic native placement is not released.
- Targeted membership rechecks retain earlier count-matched snapshots only as historical observations, never as new write authorization. Manual preparation requires exact fresh target identity, a matching independent member detail count, and explicit full-source review bound to the current source hash. The full automatic inventory gate remains unchanged in scope.
- The active and historical operation journals must both be read before any addition. A historical matching operation cannot be repeated; unresolved historical outcomes quarantine the same video across targets. Verification requires a fresh exact after-state with an independent detail count, matching identity and all prior member IDs plus the single new ID. Expired CAPTCHA dialogs also stop source access; manual verification is required.
- OCR initialization and recognition have separate deadlines and cancellation handling. Failed OCR is an analysis error requiring review, not evidence that a post is inaccessible or correctly categorized.
- Native reads are dependent on TikTok's evolving web schema and available account controls. Real-account inventory is not certified.
- Favorites collection depends on recognized Favorites-grid DOM selectors and sequential UI scrolling. Delayed pages receive a longer quiet window. Completion requires an unchanged matching Favorites Posts UI count, otherwise the scan remains partial or unverified. A synthetic 2,641-post/47-collection scale test verifies the storage, restart and pagination paths; real-account completeness and exact native identities still require live validation.
- Text-only/adaptive triage remains review-only. Photo placement and model validation require every original slide to have been fetched and analyzed. Full video evidence requires downloaded media, all requested sampled frames analyzed, audio/caption evidence and no incomplete modality. Changed source hashes invalidate prior review and preserve the original record in analysis history. Held-out confidence and precision gates are enforced per eligible class; actual real-account model accuracy is not established by synthetic tests.
- The blind benchmark freezes model outputs and evidence hashes before review, groups overlapping confirmed examples out of the sample, preserves ambiguous/unavailable results, and reports conservative accuracy and accepted precision. Complete source-bound blind reviews supply held-out calibration and testing, never model fitting. Ordinary confirmations are not independent validation; incomplete, stale or conflicting blind reviews reserve groups. Benchmark reports alone are not authorization. Reviewing the original post without consulting prior suggestions is a human requirement; the interface cannot prove reviewer independence. The sampled fully analyzed cohort does not establish accuracy on unprocessed items or on the whole account.
- Separate processing windows can survive closing the main dashboard, not closing the processing window or browser. English and Dutch navigation/common controls are available; detailed technical messages remain English.
- Audio container decoding and CDN access can fail; these remain diagnostic review states.
- Explicit HTTP 401/403/429 on media or caption downloads stops analysis before fallback requests or further inference. Systemic model/OCR failures stop the batch. Complete and partial analysis counts remain distinct. Long stored text is encoded over bounded token windows; this does not remove stored-evidence limits or revalidate earlier embeddings.
- OCR is bounded at 48,000 characters, with explicit review-only warnings on overflow; the combined text and worker input budgets include all retained fields and the model prefix. Older OCR results at the previous silent 12,000-character cap remain stored but require renewed source analysis before full-evidence eligibility. The changed analysis key does not reauthorize older predictions.
- Backup restoration deliberately does not reauthorize writes or trust historical AI predictions.
- Historical archive analysis imports are isolated from native video, journal, membership, model and benchmark records. A pack checksum is an integrity check only, not live TikTok verification, review independence or calibration.
- The installer is unsigned and opens the official browser extension manager for the user's manual Load unpacked step.

