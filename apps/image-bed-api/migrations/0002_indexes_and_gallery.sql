ALTER TABLE images ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0;
ALTER TABLE images ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE images ADD COLUMN blog_ref_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_images_hash_deleted ON images(hash, deleted_at);
CREATE INDEX IF NOT EXISTS idx_variants_relative_path ON image_variants(relative_path);
CREATE INDEX IF NOT EXISTS idx_images_public_created ON images(is_public, deleted_at, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_images_deleted_created_id ON images(deleted_at, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_images_owner_deleted_created_id ON images(owner_user_id, deleted_at, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_id ON audit_logs(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_tokens_user_created ON tokens(user_id, created_at DESC);
