export type ImageId = string;

export type ImageSource = "web" | "typora" | "cli" | "api" | "migration";

export type ImageVariantKind = "original" | "webp" | "thumb";

export interface ImageVariant {
  kind: ImageVariantKind;
  mime: string;
  relativePath: string;
  publicUrl: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
}

export interface ImageRecord {
  id: ImageId;
  ownerUserId: string;
  displayName: string;
  altText: string | null;
  source: ImageSource;
  hash: string;
  originalMime: string;
  originalExt: string;
  width: number;
  height: number;
  sizeBytes: number;
  defaultVariant: ImageVariantKind;
  createdAt: string;
  deletedAt: string | null;
  variants: ImageVariant[];
  isPublic?: boolean;
  tags?: string[];
  blogRefCount?: number;
}

export interface UploadImageResponse {
  id: ImageId;
  displayName: string;
  width: number;
  height: number;
  sizeBytes: number;
  mime: string;
  hash: string;
  url: string;
  originalUrl: string;
  thumbnailUrl: string | null;
  markdown: string;
  createdAt: string;
  /**
   * GIFs may keep original as default `url` in MVP.
   * Consumers must not assume this is always WebP.
   */
  defaultVariant: "webp" | "original";
  webpSizeBytes?: number | null;
  instant?: boolean;
  isPublic?: boolean;
  tags?: string[];
}

export interface UploadPrecheckRequest {
  hash: string;
  displayName: string;
  sizeBytes?: number;
  source?: ImageSource;
  altText?: string | null;
  isPublic?: boolean;
  tags?: string[];
}

export interface UploadPrecheckResponse {
  matched: boolean;
  image?: UploadImageResponse;
}

export interface UpdateImageRequest {
  displayName?: string;
  altText?: string | null;
  isPublic?: boolean;
  tags?: string[];
  blogRefCount?: number;
}

export interface PublicGalleryItem {
  id: ImageId;
  displayName: string;
  altText: string | null;
  width: number;
  height: number;
  sizeBytes: number;
  webpSizeBytes: number | null;
  defaultVariant: ImageVariantKind;
  url: string;
  thumbnailUrl: string;
  tags: string[];
  blogRefCount: number;
  createdAt: string;
}

export interface ListPublicGalleryResponse {
  items: PublicGalleryItem[];
  nextCursor: string | null;
}

export interface ListImagesResponse {
  items: ImageRecord[];
  nextCursor: string | null;
}
