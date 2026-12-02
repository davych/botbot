import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { SlideRenderer } from "@/components/artifacts/slide-renderer";
import { validationDraft } from "@/server/artifacts/access";
import { uuid } from "@/shared/contracts/chat";

export default async function SlideCheckPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const data = await validationDraft(id, (await headers()).get("authorization")).catch(() => undefined);
  if (!data) notFound();
  return <main className="validation-canvas">
    {data.spec.slides.map((slide, i) => <SlideRenderer key={i} slide={slide} theme={data.spec.theme}
      page={i + 1} total={data.spec.slides.length} assetUrl={assetId => "/api/internal/slide-check/" + id + "/assets/" + assetId} />)}
  </main>;
}
