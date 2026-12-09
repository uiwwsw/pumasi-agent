// Pictures attached to a question. A picture is made small in the window before it goes anywhere:
// models read a picture about 1,500 pixels wide as well as a larger one, and a small one sends fast.
import { t } from "./i18n";
import type { Attachment } from "./domain";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** The most pictures on one question. */
export const IMAGES_PER_MESSAGE = 4;
const LONG_SIDE = 1568;
const THUMB_SIDE = 240;

export const isImage = (file: { type?: string }) => IMAGE_TYPES.includes(file.type ?? "");

function drawn(source: ImageBitmap, side: number, quality: number) {
  const scale = Math.min(1, side / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  // A see-through picture is put on white: JPEG has no transparency.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

/** Read one picture: what the model gets, and a small copy that stays with the conversation. */
export async function readImage(file: File): Promise<Attachment> {
  if (file.size > 20_000_000) throw new Error(t("{name}: 파일이 너무 큽니다.", { name: file.name }));
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(t("{name}: 이미지를 열지 못했습니다.", { name: file.name }));
  }
  try {
    return {
      name: (file.name || t("이미지")).slice(0, 200),
      text: "",
      image: drawn(bitmap, LONG_SIDE, 0.85),
      thumb: drawn(bitmap, THUMB_SIDE, 0.7),
    };
  } finally {
    bitmap.close();
  }
}
