# TikTok Saved Organizer Local

**Development preview 0.2.13.** A privacy-first Chromium extension that proposes existing TikTok collections using local multilingual text embeddings, optional OCR, visual classification and speech recognition. No ChatGPT, companion helper, external AI inference, API keys, server, or telemetry.

## How a suggestion works

This example uses fictional videos. [Try the interactive example without installing anything](https://ahash.nl/en/projects/tiktok-saved-organizer-local/#example).

| Saved video | Local evidence | Suggested review |
| --- | --- | --- |
| A squat tutorial | Caption and frames both indicate strength training | Check the suggested Sport collection |
| A workout with a recipe in the caption | Text and visual cues disagree | Choose between Sport and Recipes or defer |

A ranking score describes a proposed match. It does not measure real-world accuracy. Native automatic placement is locked in this preview. A review decision alone does not move a video on TikTok.

To check the behaviour, run the unit tests, browser fixtures and synthetic scale test described below. Keep calibration and evaluation data separate. Real model inference has a separate test that downloads model files. Synthetic checks cannot establish accuracy on your own saved videos.

## Install

- Windows: download the Windows setup executable and checksum from a verified build artifact/release. Run it, select Chrome, Brave or Edge, and follow the instructions in the extension manager. The unsigned installer prepares a stable per-user extension directory; it cannot silently install a non-store Chrome extension.
- macOS/Linux: extract the extension ZIP into a permanent folder. Open the browser's extensions page, enable Developer mode and choose **Load unpacked**. Do not remove or move the extension directory during updates. Reload the extension after replacing its files.
- Click the pinned extension icon to open its small menu. Choose **Open dashboard** for the full app. While an individual TikTok post is the active tab, choose **Capture visible frame** to save a local screenshot as additional image evidence.
- Chrome Web Store distribution is not yet available. The build includes store/toolbar icons; see [store submission preparation](docs/STORE-PUBLICATION.md). Store approval, applicable TikTok terms and real-account interoperability must be verified before an end-user production release.

## Use

1. Open your own TikTok profile. Open the extension dashboard, confirm the detected account and follow the next-step button. The app can navigate the selected, matching TikTok tab to Favorites and Collections. Settings offers English and basic Dutch UI labels.
2. Select **Scan all Favorites**. The app collects unique IDs from the rendered Favorites grid, compares the count with TikTok's specific Favorites Posts counter, and saves rows and the checkpoint atomically after each step. A count mismatch or unavailable count is never marked complete. Resume the same unchanged document or recount from the top after browser restart without duplicate records. The visible-only new-items action is explicitly partial. Full scans preserve historical rows not seen in the latest count-matched pass.
   Keep the TikTok tab visible during the scan. If the apparent bottom is reached before the expected count, the collector attempts normal scroll reactivation and reports how many recovery attempts it made. Persistent stalls remain incomplete; no data is deleted.
   A partial scan can proceed to local analysis; missing count is reported as unverified, not as deleted or unavailable posts. Subsequent completed attempts compare exact IDs with the previous pass. Historical unions do not prove a current complete inventory.
   The overview separates all historically directly observed Favorites IDs from the latest pass, best completed pass and newly observed IDs across all passes. Collection-only and restored review-only records are not treated as direct observations. Recover more with fresh scans performs at most two explicit reload passes and stops after no gain or a count-matched pass. Never-observed collection candidates are checked before previously seen favorites. The historical count difference is arithmetic, not a proof of missing current IDs.
   Faster scanning extracts metadata only from newly observed IDs, ignores unrelated attribute mutations, and traverses contiguous already-rendered card areas with overlap. If cards disappear during accelerated traversal, the scanner rewinds and uses conservative viewport steps for that pass. Partial scans keep the longer recovery waits. Sync all in separate window runs the complete read-only discovery workflow with the main dashboard closed; the TikTok tab must remain active and visible. The full sync individually checks newly discovered candidates only, up to 100 per run. Use Check missing known posts to recheck previously observed posts explicitly. A service worker cannot read TikTok's rendered DOM; tab-free authenticated Favorites access has not been validated. No session credentials or signed request URLs are exported.
	   Multi-source recovery in Overview combines the scan, previous local records and individually audited collection IDs. Collection-only discoveries are not marked as Favorites unless authenticated exact post detail explicitly reports collected:true. This native evidence is tracked separately from directly observed Favorites; conflicts remain review-only and no placement is approved. A partial collection inventory can be audited for discovery, but cannot satisfy the full placement gate. Check known missing IDs sequentially in batches of up to 100; exact accessible posts, HTTP 404/410 at known canonical URLs and unverified responses are recorded separately. No unknown IDs are invented, and no existing data is deleted. Set daily or weekly periodic Favorites sync explicitly in Overview. It runs only in an open browser on your active own Favorites tab; it does not switch tabs or navigate to another page. The schedule defers otherwise. The count gap is not reduced by unverified collection candidates.
3. Sync collection inventory. The app compares native collection identities and counts against visible cards and reports mismatches. Use the independent membership audit to check existing placements. A partial audit does not prove that a post is unassigned.
4. Start analysis. The default is ten items per batch, with adaptive text-first analysis. Strong text-only triage stays review-only; full analysis applies enabled media stages and must cover every original photo slide before photo placement. Choose full analysis when you need complete evidence. **Retry incomplete source analyses** queues only previously analyzed favorites with incomplete evidence, preserving their existing records and labels. Media URLs are restricted to recognized CDN origins and the two exact native playback hosts observed in authenticated post details. OCR has bounded startup and recognition. Model weights download from pinned Hugging Face model revisions, but inference runs in the browser. Use Settings for device recommendations and diagnostics. Separate processing windows allow the main dashboard to be closed during a job; keep the processing window and TikTok tab open.
   Explicit HTTP 401/403/429 or verification blocks on original media and captions stop the analysis without attempting fallback media. Systemic OCR/model failures stop the batch. Full-evidence and partial analyses are counted separately, and interruptions are retained in batch history. The local E5 encoder processes bounded consecutive token windows for long stored text instead of silently truncating to the first model window. Text exceeding the existing stored-evidence limits remains review-only.
5. Use the library grid/list, media, collection, status and confidence filters, selection and local preview. Review the proposed collection, alternatives, ranking signals, and exact evidence; confirm, correct or defer it. Collection descriptions can be drafted from authentic observed member content, but only saved with confirmation. The personal classifier learns only from explicitly confirmed authentic examples with complete evidence and source-bound full-original review. Ordinary confirmations remain local review decisions.
6. Train & validate. Ranking scores are not probabilities. Only independently validated, calibrated predictions can be marked eligible. Use the blind classification benchmark in Review to freeze a reproducible sample of fully analyzed, unconfirmed posts from groups not represented in confirmed examples. Review complete original content without consulting suggestions, record a label or an ambiguous/unavailable decision, and export the completed private report. This measures a selected analyzed cohort, not the entire library. Completed, current-source blind decisions supply separate held-out calibration and test groups; they never fit the model. Incomplete, stale or conflicting reviews reserve their groups without supplying labels. A report cannot enable native writes. No automatic TikTok mutation is enabled in the preview.
7. Use **Audit all memberships** for a fresh full read-only audit. **Recheck unresolved memberships** navigates only to identified collections lacking a count-matched snapshot, preserves older evidence separately and reports observed, profile and native detail counts. Retained count matches are not fresh membership readbacks. Collection discovery uses targeted rechecks after the first audit. A CAPTCHA or access restriction stops the run, without navigating away from a challenge. Export the private audit history if needed.
8. For manual placement, open the exact existing collection, refresh the inventory and explicitly attest to reviewing the complete original post when confirming its label. An individually verified target can be prepared even if unrelated collection identities remain unresolved; this requires a fresh, count-matched exact before-state. Add it using TikTok's own UI. Verify the journal entry against a fresh exact membership read. Uncertain results are not retried. Automatic native placement remains disabled.
9. On an individual TikTok post, click the extension icon and capture a visible frame. The screenshot is stored in local IndexedDB and can be included in a native evidence ZIP.
10. Export a private backup or review CSV. Keep these local; don't commit them. JSON backups retain screenshot metadata but not screenshot bytes; use the native evidence ZIP to preserve image bytes.
11. To remove an account's data from this browser, open Settings → Privacy & data and choose **Delete all local data for this account**. This does not change TikTok and does not delete backup files already downloaded.

### Migrating from the previous Organizer

Historical local archive analyses can be imported separately in Settings → Backup & migration. The account-scoped JSON pack uses schema `historical-archive-analysis-v1`, a SHA-256 checksum of the serialized rows and per-result source, media and result hashes. Imported rankings appear only as historical diagnostics beside known posts, including the historical target scope. Unknown posts are skipped and duplicate results are idempotent; conflicting result identities are rejected. No current evidence, review decisions, confidence, classifier training, benchmark or placement state is changed. The checksum does not authenticate the originating observation.

Select multiple files in Settings → Backup & migration: the previous videos.json, writeback-verified.json, the approved scope-exclusions JSON and the exact photo-review plan. The importer supports the previous ID-keyed database, historical posts, exclusions, photo decisions and placement journal. Historical AI scores and approvals are retained as read-only history, never treated as fresh confirmation or write authorization. TikTok Favorites are collected from the logged-in browser tab, not from an uploaded export.

## Build from source

Requires Node.js 22+ and npm. The end user does not need Node.js.

    npm ci
    npm test
    npm run build
    npx playwright install chromium
    npm run test:browser
    npm run test:scale

Load dist/extension unpacked. To test real local model inference with public model downloads in a separate fixture browser:

    npm run test:models

On Windows, build the executable installer and extension ZIP:

    npm run installer

Output: artifacts/TikTokSavedOrganizerLocal-Setup.exe, artifacts/TikTokSavedOrganizerLocal-extension.zip and SHA256SUMS.txt. The installer uses the Windows .NET Framework compiler, requires no admin privileges and never changes browser security policies. Its self-test extracts and verifies the payload into an isolated temporary directory.

## Architecture

    TikTok authenticated Favorites tab
                     |
       visible cards + sequential UI scrolling
                     |
       account checks + unique video IDs
                     |
       resumable IndexedDB collection log
                     |
           persistent IndexedDB queue
                     |
        native descriptions and subtitles
                     |
      +------------+-----------+------------+
      | E5 text    | local OCR | local CLIP |
      | embeddings | images   | vision     |
      +------------+-----------+------------+
                     |
             optional local Whisper
                     |
        personal collection ranking + review
                     |
       grouped train/tune/calibrate/test
                     |
            calibrated suggestion
                     |
       manual native action + exact readback
                     |
              durable local journal

All private data is separated by account and remains in IndexedDB. Public model weights are fetched on demand from revision-pinned sources; no media is uploaded to an AI endpoint. Jobs may run in a separate processing window, with exclusive account locks and durable checkpoints. Closing that window or the browser interrupts work; resume safely after reopening. No perpetual background process is required.

## Important boundaries

- This is not a production-ready public release. The native web interface changes frequently. If the own-account marker, native collection or media schema is not recognized, the app fails closed.
- Favorites collection reads only the rendered grid on the user's own authenticated profile and scrolls the normal page UI. It does not read cookies, passwords, private messages or unrelated account data. It does not call TikTok mutation endpoints or alter favorites, likes, follows or collections.
- A scan is marked complete only after three stable end-of-list checks and an unchanged, exactly matching Favorites Posts UI count. This is stronger corroboration, not an independent server-side proof. A mismatch is partial, an absent count is unverified, and neither reconciles missing posts. The 2,641-item and 47-collection scale test uses synthetic fixtures, not a certification of a live account.
- Native automatic placement is deliberately locked. A single-operation safety contract and regression tests exist, but no real write adapter is shipped. A fresh policy review and independent live tests are required before enabling it.
- A collection count mismatch (such as one missing collection) is not inferred away. It blocks placement until the complete inventory is verified.
- Media limits in this preview: 100 MB video, five-minute decoded audio, 35 photo slides, four or ten sampled video frames, and 5 MB per manually captured screenshot. If audio cannot be decoded, captions are missing, or a slide is inaccessible, the item remains under review rather than fabricating evidence.
- Model downloads and processing speed depend on hardware and network. OCR currently bundles English and Dutch, while text and speech models are multilingual. CPU is default; WebGPU is optional with CPU fallback.
- Backup and legacy imports are conservative. Imported labels are suggestions and cannot authorize writes. Original personal exports and prior helper files are not included in this repository.
- Model confidence is calibrated on grouped, separate train/tune/calibration/test sets. A release threshold is not a guarantee of accuracy on every account. Low-data and out-of-distribution categories remain review-only.

See docs/MODELS.md, PRIVACY.md, SECURITY.md and docs/RELEASE-GATES.md. Independent project, not affiliated with TikTok.


