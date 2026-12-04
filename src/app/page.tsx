import { headers } from "next/headers";
import { Suspense } from "react";
import { Workspace, WorkspaceLoading } from "@/components/workspace";
import { isPublicRequest } from "@/server/auth";

export default async function Page() {
  const registrationAllowed = !isPublicRequest(await headers());
  return <Suspense fallback={<WorkspaceLoading />}><Workspace registrationAllowed={registrationAllowed} /></Suspense>;
}
