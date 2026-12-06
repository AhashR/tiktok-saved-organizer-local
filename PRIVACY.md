# Privacy

The extension does not create an account on a separate service. It operates in the selected, authenticated TikTok browser tab and reads only the selected account's favorite and collection data. The user explicitly selects the account and browser tab.

- Local storage: video IDs, canonical links, selected account handle, descriptions, transcribed text, OCR text, image scores, embeddings, collection descriptions, reviewed labels, hashes, local settings, inventory and placement journal. Data is separated by account.
- Favorites collection: reads video links and metadata only from a recognized Favorites grid on the user's own authenticated profile. It advances the page's normal scroll UI sequentially and saves account-scoped checkpoints atomically with the observed rows. It does not read browser cookies, passwords, private messages or unrelated profile activity. Completion requires an unchanged matching count from the specific Favorites Posts counter; this is UI corroboration, not independent server proof.
- Media: fetched from allowlisted TikTok CDN hosts, temporarily decoded in memory and hashed. Local analysis can store a small JPEG thumbnail. The optional local media viewer uses temporary blob URLs and releases them on close. Signed media URLs are not written to the database. Content is not uploaded to AI services.
- Visible frames: only captured after the user clicks the extension icon and chooses **Capture visible frame** on an individual TikTok post. The JPEG screenshot (maximum 5 MB) and its SHA-256 hash are stored in the account's local IndexedDB record. It is not uploaded.
- Model downloads: on first use, public configurations and model weights may be downloaded from Hugging Face and its CDN. Model identifiers and ordinary connection metadata are visible to the download host, but no personal content is sent as inference input. Executable runtimes are packaged with the extension. 
- Telemetry: none. No analytics, cloud database, advertising, tracking, paid API, credentials export or local helper.
- Permissions: TikTok host permission for the adapter, tab and scripting permissions to use an explicitly selected TikTok tab, activeTab for a user-initiated visible-frame screenshot, local storage and unlimited storage for the on-device database. Model and media hosts are optional, requested only for analysis or model tests.
- Backups: generated locally on request. The user is responsible for securing and deleting them. Removing the extension may delete its local storage. Browser settings can also clear extension data.
- Account deletion: Settings → Privacy & data → Delete all local data for this account removes every IndexedDB record for the selected account and clears the active-account selection. This does not change anything on TikTok. Backups and exports previously downloaded by the user are not affected.
- The preview does not mutate TikTok. Native user actions in TikTok are governed by TikTok's own privacy policy and terms.

Contact: use the GitHub repository's issues for non-sensitive reports. Do not post personal exports, tokens, private videos or account data publicly.

