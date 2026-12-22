-- Comentarios de lectores sin cuenta (nombre + texto), con moderación y antispam,
-- y reacciones ("me gusta" y otras) a los artículos.
--
-- Todo el acceso público pasa por las rutas /api/articles/[id]/comments y
-- /api/articles/[id]/reactions, que usan la service role: los lectores no leen ni
-- escriben estas tablas directamente (así nunca ven ip_hash ni pueden saltarse el antispam).

-- ─── Comentarios ───────────────────────────────────────────────────
ALTER TABLE public.comments ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.comments ALTER COLUMN is_approved SET DEFAULT false;

ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS author_name TEXT;
ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS is_spam BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS spam_reason TEXT;
-- Hash (SHA-256 con sal del servidor) de la IP: permite limitar y bloquear sin guardar la IP
ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS ip_hash TEXT;
ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS user_agent TEXT;
-- Hash del texto normalizado, para detectar el mismo mensaje repetido
ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS content_hash TEXT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'comments_author_name_length') THEN
        ALTER TABLE public.comments ADD CONSTRAINT comments_author_name_length
            CHECK (author_name IS NULL OR char_length(author_name) BETWEEN 2 AND 60) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'comments_content_length') THEN
        ALTER TABLE public.comments ADD CONSTRAINT comments_content_length
            CHECK (char_length(content) BETWEEN 1 AND 2000) NOT VALID;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS comments_article_approved_idx
    ON public.comments (article_id, created_at DESC) WHERE is_approved;
CREATE INDEX IF NOT EXISTS comments_ip_hash_created_idx
    ON public.comments (ip_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS comments_content_hash_idx
    ON public.comments (content_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS comments_moderation_idx
    ON public.comments (is_spam, is_approved, created_at DESC);

-- Sin lectura ni escritura pública directa: solo el servidor (service role) y los admins
DROP POLICY IF EXISTS "Approved comments are viewable by everyone" ON public.comments;
DROP POLICY IF EXISTS "Users can insert comments" ON public.comments;
DROP POLICY IF EXISTS "Users can update their own comments" ON public.comments;
DROP POLICY IF EXISTS "Admins can manage all comments" ON public.comments;
CREATE POLICY "Admins can manage all comments" ON public.comments
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Remitentes bloqueados desde la moderación (por hash de IP)
CREATE TABLE IF NOT EXISTS public.comment_blocked_senders (
    ip_hash TEXT PRIMARY KEY,
    reason TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE public.comment_blocked_senders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins manage blocked senders" ON public.comment_blocked_senders;
CREATE POLICY "Admins manage blocked senders" ON public.comment_blocked_senders
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ─── Reacciones ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.article_reactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    article_id UUID NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
    -- Identificador anónimo del lector (cookie aleatoria, guardada como hash)
    visitor_hash TEXT NOT NULL,
    reaction TEXT NOT NULL CHECK (reaction IN ('like', 'love', 'insightful', 'blessed')),
    ip_hash TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (article_id, visitor_hash)
);
CREATE INDEX IF NOT EXISTS article_reactions_article_idx ON public.article_reactions (article_id, reaction);
CREATE INDEX IF NOT EXISTS article_reactions_ip_idx ON public.article_reactions (ip_hash, created_at DESC);

ALTER TABLE public.article_reactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins can read reactions" ON public.article_reactions;
CREATE POLICY "Admins can read reactions" ON public.article_reactions
    FOR SELECT USING (public.is_admin());

-- Totales por tipo de reacción de un artículo
CREATE OR REPLACE FUNCTION public.article_reaction_counts(p_article_id UUID)
RETURNS TABLE (reaction TEXT, total BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT r.reaction, pg_catalog.count(*)::BIGINT
    FROM public.article_reactions r
    WHERE r.article_id = p_article_id
    GROUP BY r.reaction;
$$;

GRANT EXECUTE ON FUNCTION public.article_reaction_counts(UUID) TO anon, authenticated, service_role;
