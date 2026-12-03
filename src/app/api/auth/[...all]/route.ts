import { toNextJsHandler } from "better-auth/next-js";
import { authForRequest } from "@/server/auth";

export const { GET, POST } = toNextJsHandler(request => authForRequest(request.headers).handler(request));
