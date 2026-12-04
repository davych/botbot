import { actor } from "@/server/dal";
import { assetContent } from "@/server/services/artifacts";
import { handle } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const asset = await assetContent(who.id, uuid.parse((await params).id), request.signal);
    return new Response(new Uint8Array(asset.bytes), { headers: {
      "Content-Type": asset.type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    } });
  });
}
