import { keystoneContext } from "@/features/keystone/context";
import { cafeImageStorageUrl, parseCafeImageFile } from "@/features/keystone/mutations/cafeStorefrontPolicy";

export const dynamic = "force-dynamic";

const CONTENT_TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" } as const;
const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * Menu photos under one stable address. An upload gets a new id, so a photo at an id never changes and
 * browsers and the image optimizer may keep it for good.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const image = parseCafeImageFile((await params).file);
  if (!image) return missing();
  const known = await keystoneContext.prisma.menuItemImage.findFirst({
    where: { image_id: image.id, image_extension: image.extension },
    select: { id: true },
  });
  if (!known) return missing();
  const source = await cafeImageStorageUrl(keystoneContext, image);
  if (!source) return missing();
  const stored = await fetch(source, { cache: "no-store" }).catch(() => null);
  if (!stored?.ok || !stored.body) return missing();
  const headers = new Headers({
    "Content-Type": CONTENT_TYPES[image.extension],
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });
  const length = stored.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  return new Response(stored.body, { headers });
}
