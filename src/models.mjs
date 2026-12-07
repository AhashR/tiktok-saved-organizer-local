import {sha256} from './core.mjs';
// Public model files are downloaded only after the user requests analysis.
// Exact upstream revisions are pinned. Inference is performed in the local worker.
export const MODELS={
  text:{id:'Xenova/multilingual-e5-small',revision:'761b726dd34fb83930e26aab4e9ac3899aa1fa78',task:'feature-extraction',dtype:'q8',label:'Multilingual E5 Small',license:'MIT (upstream intfloat/multilingual-e5-small)'},
  vision:{id:'Xenova/clip-vit-base-patch32',revision:'6b7c523703ae26e39be4b03774966f8571c7f523',task:'zero-shot-image-classification',dtype:'q8',label:'CLIP ViT-B/32',license:'MIT'},
  speech:{id:'onnx-community/whisper-tiny',revision:'ff4177021cc41f7db950912b73ea4fdf7d01d8e7',task:'automatic-speech-recognition',dtype:'q8',label:'Whisper Tiny (multilingual)',license:'MIT (upstream OpenAI Whisper)'}
};
export const MODEL_ORIGINS=['https://huggingface.co/*','https://*.huggingface.co/*','https://*.hf.co/*'];
export const MEDIA_ORIGINS=['https://*.tiktokcdn.com/*','https://*.tiktokcdn-eu.com/*','https://*.tiktokcdn-us.com/*','https://*.tiktokv.com/*','https://*.byteoversea.com/*','https://*.ibytedtos.com/*','https://*.muscdn.com/*','https://v16-webapp-prime.tiktok.com/*','https://v19-webapp-prime.tiktok.com/*'];
export const VERSION='2026-12-07-local-preview-6';
export const TEXT_KEY=MODELS.text.id+'@'+MODELS.text.revision;
export async function analysisKeyFor(profiles,settings){
  return sha256(JSON.stringify([VERSION,settings.strategy||'adaptive',settings.ocr,settings.speech,settings.vision,settings.deep,profiles.map(p=>[p.id,p.name,p.description||'']).sort((a,b)=>a[0].localeCompare(b[0]))]));
}

