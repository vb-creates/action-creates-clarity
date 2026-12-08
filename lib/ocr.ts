import path from "node:path";
import { parseXPostUrl } from "./text";

export type OcrPrefill = {
  handle: string;
  name: string;
  postText: string;
  postUrl: string;
  ocrText: string;
};

export async function recognizeTweet(bytes: Buffer): Promise<OcrPrefill> {
  const text = await readImage(bytes);
  return { ...prefillFromOcr(text), ocrText: text };
}

export function prefillFromOcr(text: string): Omit<OcrPrefill, "ocrText"> {
  const urlMatch = text.match(/https?:\/\/(?:x|twitter)\.com\/[A-Za-z0-9_]+\/status\/\d+/i);
  let postUrl = "";
  let handle = "";
  if (urlMatch) {
    try {
      const parsed = parseXPostUrl(urlMatch[0]);
      postUrl = parsed.url;
      handle = parsed.handle;
    } catch {
      postUrl = "";
    }
  }
  if (!handle) {
    const at = text.match(/@([A-Za-z0-9_]{1,15})/);
    handle = at?.[1] || "";
  }
  return { handle, name: "", postText: text.trim(), postUrl };
}

async function readImage(bytes: Buffer): Promise<string> {
  const { createWorker } = await import("tesseract.js");
  const langPath = path.join(process.cwd(), "vendor", "tesseract");
  const worker = await createWorker("eng", 1, {
    langPath,
    cachePath: langPath,
    gzip: true,
  });
  try {
    const result = await worker.recognize(bytes);
    return result.data.text || "";
  } finally {
    await worker.terminate();
  }
}
