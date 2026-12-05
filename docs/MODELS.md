# Local models and licenses

All inference is on device in the Chromium extension. The initial text, vision and speech downloads are public weight/config downloads only. No prompts, media, account identifiers or classification results are sent to any model provider. Executable JavaScript/WASM is bundled at build time.

| Component | Pinned upstream repository/revision | License |
|---|---|---|
| Multilingual E5 small | Xenova/multilingual-e5-small @ 761b726dd34fb83930e26aab4e9ac3899aa1fa78 | Upstream intfloat/multilingual-e5-small, MIT; verify converted-model provenance before a store release |
| CLIP ViT B/32 | Xenova/clip-vit-base-patch32 @ 6b7c523703ae26e39be4b03774966f8571c7f523 | MIT |
| Whisper Tiny multilingual | onnx-community/whisper-tiny @ ff4177021cc41f7db950912b73ea4fdf7d01d8e7 | Upstream OpenAI Whisper, MIT; verify converted-model provenance before a store release |
| Tesseract | npm tesseract.js 7.0.0 + bundled core and English/Dutch traineddata | Apache-2.0; see included licenses |
| Transformers.js | npm @huggingface/transformers 4.3.2 | Apache-2.0; see included licenses |
| ONNX Runtime Web | exact npm lockfile version | MIT; see included license |

The pinned revisions are model-data versions, not a claim that every optional runtime combination has been certified. Quantized models and CPU fallback are used by default. Local model caching reduces repeat downloads. The model weights are not embedded in this source repository.

