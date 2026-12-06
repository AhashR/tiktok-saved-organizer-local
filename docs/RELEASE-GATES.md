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
- Native reads are dependent on TikTok's evolving web schema and available account controls. Real-account inventory is not certified.
- Favorites collection currently depends on recognized Favorites-grid DOM selectors and sequential UI scrolling. A live Chrome probe showed that TikTok can append another page several seconds after an apparent end-of-list signal. The collector now waits for a longer quiet window before counting an empty end round; full real-account completeness still requires a complete scan and independent count comparison.
- Audio container decoding and CDN access can fail; these remain diagnostic review states.
- Backup restoration deliberately does not reauthorize writes or trust historical AI predictions.
- The installer is unsigned and opens the official browser extension manager for the user's manual Load unpacked step.

