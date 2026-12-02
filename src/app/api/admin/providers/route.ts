import { actor } from "@/server/dal";
import { providerList, putProvider } from "@/server/providers/config";
import { handle, json, sameOrigin } from "@/server/web";
import { providerInput } from "@/shared/contracts/config";

export function GET(request: Request) {
  return handle(async () => json(await providerList(await actor(request.headers))));
}
export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    return json(await putProvider(await actor(request.headers), providerInput.parse(await request.json())), 201);
  });
}
