import sharp from "sharp";
import { avatarUploadLimit } from "@/shared/contracts/bot-avatar";
import { HttpError } from "../dal";

export async function encodeBotAvatar(file: File) {
  if (!file.size || file.size > avatarUploadLimit) throw new HttpError(413, "头像须在 1 MB 以内。");
  const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 12_000_000 });
  const metadata = await image.metadata().catch(() => undefined);
  if (!metadata?.width || !metadata.height || !["png", "jpeg", "webp"].includes(metadata.format)
      || (metadata.pages ?? 1) !== 1) {
    throw new HttpError(400, "请选择静态 PNG、JPEG 或 WebP 图片。");
  }
  const bytes = await image.autoOrient().resize(96, 96, { fit: "cover" }).webp({ quality: 78 }).toBuffer()
    .catch(() => { throw new HttpError(400, "头像图片损坏。"); });
  return "data:image/webp;base64," + bytes.toString("base64");
}
