import { timingSafeEqual } from "node:crypto";

import { fingerprintInput } from "./idempotency";
import type { InventoryRequirement } from "./coffeeInventoryConsumption";
import { cafeCustomerError } from "../lib/cafeCustomerError";

/** Shared storefront rules so the quote, menu and order creation agree. */

export { CAFE_PICKUP_PREP_BUFFER_MINUTES, cafeEarliestPickupMinutes } from "../../lib/pickup-quote";

export type CafeQuoteTerms = {
  currencyCode: string;
  subtotal: number;
  tax: number;
  total: number;
  estimatedPickupMinutes: number;
  lines: Array<{ menuItemId: string; quantity: number; modifierIds: string[]; unitPrice: number }>;
};

/** Opaque token for the exact commercial terms a customer reviewed; order creation recomputes and compares it. */
export function cafeQuoteToken(terms: CafeQuoteTerms) {
  return fingerprintInput({
    currencyCode: terms.currencyCode,
    subtotal: terms.subtotal,
    tax: terms.tax,
    total: terms.total,
    estimatedPickupMinutes: terms.estimatedPickupMinutes,
    lines: terms.lines.map((line) => ({ menuItemId: line.menuItemId, quantity: line.quantity, modifierIds: [...line.modifierIds].sort(), unitPrice: line.unitPrice })),
  });
}

/** A menu item is published when it is available and either uncategorized or in an active category. */
export function isPublishedMenuItem(item: { available?: boolean | null; category?: { active?: boolean | null } | null }) {
  return Boolean(item.available) && (!item.category || item.category.active !== false);
}

export const PUBLISHED_MENU_ITEM_WHERE = {
  available: true,
  OR: [{ categoryId: null }, { category: { active: true } }],
};

type StockReader = {
  inventoryItem: { findMany(args: Record<string, unknown>): Promise<Array<Record<string, unknown>>> };
};

/** Read-only check that current stock covers the requirements. It is not a reservation; acceptance re-checks under locks. */
export async function assertCafeRequirementsInStock(client: StockReader, storeId: string, requirements: InventoryRequirement[]) {
  const inventory = requirements.filter((requirement): requirement is Extract<InventoryRequirement, { kind: "inventory" }> => requirement.kind === "inventory");
  if (!inventory.length) return;
  const rows = await client.inventoryItem.findMany({ where: { storeId, id: { in: inventory.map((requirement) => requirement.inventoryItemId) } }, select: { id: true, currentStock: true } });
  const stock = new Map(rows.map((row) => [String(row.id), Number(row.currentStock)]));
  for (const requirement of inventory) {
    const available = stock.get(requirement.inventoryItemId);
    if (available === undefined || !Number.isFinite(available) || available < requirement.quantity) throw cafeCustomerError("Part of this order is sold out right now");
  }
}

const RECEIPT_KEY_PATTERN = /^[0-9a-f]{64}$/;

/** Receipt keys are 32 random bytes as lowercase hex, created by the customer's browser for one pickup request. */
export function normalizeCafeReceiptKey(value?: string | null) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !RECEIPT_KEY_PATTERN.test(value)) throw new Error("Receipt key is invalid");
  return value;
}

export function cafeReceiptKeyMatches(presented?: string | null, stored?: string | null) {
  if (!presented || !stored || presented.length !== stored.length) return false;
  return timingSafeEqual(Buffer.from(presented), Buffer.from(stored));
}

const IMAGE_REFERENCE_PREFIX = "keystone-image:my_images/";
const IMAGE_EXTENSIONS = ["jpg", "png", "webp", "gif"] as const;
type ImageExtension = (typeof IMAGE_EXTENSIONS)[number];
type ImagesContext = { images(storage: string): { getUrl(id: string, extension: ImageExtension): Promise<string> } };

/** Stable reference to an uploaded Keystone image (signed URLs expire, so snapshots keep the id, not the URL). */
export function cafeUploadedImageReference(image?: { image_id?: string | null; image_extension?: string | null } | null) {
  if (!image?.image_id || !IMAGE_EXTENSIONS.includes(image.image_extension as ImageExtension)) return null;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(image.image_id)) return null;
  return `${IMAGE_REFERENCE_PREFIX}${image.image_id}.${image.image_extension}`;
}

function legacyImagePath(imagePath?: string | null) {
  if (!imagePath) return null;
  if (/^(https?:|data:|blob:)/.test(imagePath) || imagePath.startsWith("/images/")) return imagePath;
  return imagePath.startsWith("/") ? `/images${imagePath}` : `/images/${imagePath}`;
}

export const CAFE_IMAGE_ROUTE = "/api/menu-image";

/** "<image id>.<extension>" from the menu photo route, or null when it is not a well-formed uploaded image name. */
export function parseCafeImageFile(file?: string | null) {
  const match = /^([A-Za-z0-9_-]{1,128})\.([a-z]{3,4})$/.exec(file || "");
  if (!match || !IMAGE_EXTENSIONS.includes(match[2] as ImageExtension)) return null;
  return { id: match[1], extension: match[2] as ImageExtension };
}

/** Short-lived storage link for one uploaded menu photo; only the menu photo route reads it, server side. */
export async function cafeImageStorageUrl(context: unknown, image: { id: string; extension: ImageExtension }) {
  try {
    return await (context as ImagesContext).images("my_images").getUrl(image.id, image.extension);
  } catch {
    return null;
  }
}

/** Resolve a menu image or order snapshot reference to a displayable URL; missing or unreadable images fall back to null. */
export async function resolveCafeImageUrl(context: unknown, reference?: string | null) {
  if (!reference) return null;
  if (!reference.startsWith(IMAGE_REFERENCE_PREFIX)) return legacyImagePath(reference);
  const [id, extension] = reference.slice(IMAGE_REFERENCE_PREFIX.length).split(".");
  if (!id || !IMAGE_EXTENSIONS.includes(extension as ImageExtension)) return null;
  // A stable same-origin path, not the storage link: storage links are re-signed on every read and expire,
  // so browsers could never cache a photo and a saved cart lost its pictures after the link ran out.
  return parseCafeImageFile(`${id}.${extension}`) ? `${CAFE_IMAGE_ROUTE}/${id}.${extension}` : null;
}

/** The primary image reference for a menu item: uploaded image first, then the legacy path, then the legacy URL. */
export function cafeMenuItemImageReference(item: { imageUrl?: string | null; menuItemImages?: Array<{ imagePath?: string | null; image_id?: string | null; image_extension?: string | null }> | null }) {
  const primary = item.menuItemImages?.[0];
  return cafeUploadedImageReference(primary) || primary?.imagePath || item.imageUrl || null;
}
