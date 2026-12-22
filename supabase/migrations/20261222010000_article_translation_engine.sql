-- Motor con el que se hizo cada traducción automática (claude / deepl).
-- Las traducciones automáticas son permanentes: se guardan una vez y no se
-- regeneran; esta columna es solo informativa (para el CMS y auditoría).

ALTER TABLE public.article_translations
    ADD COLUMN IF NOT EXISTS translation_engine TEXT;

-- Las traducciones automáticas existentes se hicieron con DeepL.
UPDATE public.article_translations
    SET translation_engine = 'deepl'
    WHERE is_machine_translated = true AND translation_engine IS NULL;
