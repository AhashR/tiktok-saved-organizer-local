# TikTok Saved Organizer Local

**Development preview 0.1.0.** A privacy-first Chromium extension that proposes existing TikTok collections using local multilingual text embeddings, optional OCR, visual classification and speech recognition. No ChatGPT, companion helper, external AI inference, API keys, server, or telemetry.

## Install

- Windows: download the Windows setup executable and checksum from a verified build artifact/release. Run it, select Chrome, Brave or Edge, and follow the instructions in the extension manager. The unsigned installer prepares a stable per-user extension directory; it cannot silently install a non-store Chrome extension.
- macOS/Linux: extract the extension ZIP into a permanent folder. Open the browser's extensions page, enable Developer mode and choose **Load unpacked**. Do not remove or move the extension directory during updates. Reload the extension after replacing its files.
- Click the pinned extension icon to open its small menu. Choose **Open dashboard** for the full app. While an individual TikTok post is the active tab, choose **Capture visible frame** to save a local screenshot as additional image evidence.
- Chrome Web Store distribution is not yet available. Store approval, applicable TikTok terms and real-account interoperability must be verified before an end-user production release.

## Use

1. Open your own TikTok profile. Open the extension dashboard, select the TikTok tab, detect or enter your username, and confirm the account.
2. In the selected tab, open your own TikTok profile and choose **Favorites**. Select **Scan all Favorites** in the dashboard. The extension reads the rendered Favorites grid, scrolls through the list sequentially, deduplicates video IDs and saves a checkpoint after every scroll step. Pause and resume are supported.
3. In TikTok, open Favorites > Collections on your own profile. Sync collection inventory. The app compares native collection identities and counts against visible cards. Incomplete inventories are explicitly reported.
4. Start analysis. Choose a batch size of 10, 50 or all queued posts and an interval of 1, 5 or 10 seconds. Allow the requested model/media download permissions. Model weights download from pinned Hugging Face model revisions, but inference runs in the browser. OCR code and English/Dutch OCR language data are bundled. All four modalities are included.
5. Review the proposed collection, confirm or correct it. Descriptions can be edited locally to teach the model. The personal classifier learns only from explicitly confirmed authentic examples.
6. Train & validate. Ranking scores are not probabilities. Only independently validated, calibrated predictions can be marked eligible. No automatic TikTok mutation is enabled in the preview.
7. Use **Audit all memberships** to read every existing collection sequentially. The selected TikTok tab is temporarily opened to one collection and restored after the read-only audit. Export the membership report if needed.
8. For manual placement, open the exact existing collection, refresh the inventory and prepare one confirmed authentic favorite. Add it using TikTok's own UI. Verify the journal entry against a fresh exact membership read. Uncertain results are not retried.
9. On an individual TikTok post, click the extension icon and capture a visible frame. The screenshot is stored in local IndexedDB and can be included in a native evidence ZIP.
10. Export a private backup or review CSV. Keep these local; don't commit them. JSON backups retain screenshot metadata but not screenshot bytes; use the native evidence ZIP to preserve image bytes.
11. To remove an account's data from this browser, open Settings → Privacy & data and choose **Delete all local data for this account**. This does not change TikTok and does not delete backup files already downloaded.

### Migrating from the previous Organizer

Select multiple files in Settings → Backup & migration: the previous videos.json, writeback-verified.json, the approved scope-exclusions JSON and the exact photo-review plan. The importer supports the previous ID-keyed database, historical posts, exclusions, photo decisions and placement journal. Historical AI scores and approvals are retained as read-only history, never treated as fresh confirmation or write authorization. TikTok Favorites are collected from the logged-in browser tab, not from an uploaded export.

## Build from source

Requires Node.js 22+ and npm. The end user does not need Node.js.

    npm ci
    npm test
    npm run build
    npx playwright install chromium
    npm run test:browser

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

All private data is separated by account and remains in IndexedDB. Public model weights are fetched on demand from revision-pinned sources; no media is uploaded to an AI endpoint. The app uses a long-lived dashboard tab for model processing and durable checkpoints so closed browser tabs can be resumed safely. No perpetual background process is required.

## Important boundaries

- This is not a production-ready public release. The native web interface changes frequently. If the own-account marker, native collection or media schema is not recognized, the app fails closed.
- Favorites collection reads only the rendered grid on the user's own authenticated profile and scrolls the normal page UI. It does not read cookies, passwords, private messages or unrelated account data. It does not call TikTok mutation endpoints or alter favorites, likes, follows or collections.
- A scan is marked finished only after the visible list reaches the bottom and three consecutive end-of-list checks produce no new items or list growth. TikTok does not expose a verified total through this UI, so a finished scan is an exhausted visible-list result, not an independent proof that every saved item was returned.
- Native automatic placement is deliberately locked. A single-operation safety contract and regression tests exist, but no real write adapter is shipped. A fresh policy review and independent live tests are required before enabling it.
- A collection count mismatch (such as one missing collection) is not inferred away. It blocks placement until the complete inventory is verified.
- Media limits in this preview: 100 MB video, five-minute decoded audio, 35 photo slides, four or ten sampled video frames, and 5 MB per manually captured screenshot. If audio cannot be decoded, captions are missing, or a slide is inaccessible, the item remains under review rather than fabricating evidence.
- Model downloads and processing speed depend on hardware and network. OCR currently bundles English and Dutch, while text and speech models are multilingual. CPU is default; WebGPU is optional with CPU fallback.
- Backup and legacy imports are conservative. Imported labels are suggestions and cannot authorize writes. Original personal exports and prior helper files are not included in this repository.
- Model confidence is calibrated on grouped, separate train/tune/calibration/test sets. A release threshold is not a guarantee of accuracy on every account. Low-data and out-of-distribution categories remain review-only.

See docs/MODELS.md, PRIVACY.md, SECURITY.md and docs/RELEASE-GATES.md. Independent project, not affiliated with TikTok.


