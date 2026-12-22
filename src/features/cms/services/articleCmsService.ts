// Article CRUD service for the admin CMS
import { createClient } from '@/lib/supabase/server'
import type { ArticleDraft } from '../types/cms'

export const articleCmsService = {
    async create(authorId: string, draft: ArticleDraft) {
        const supabase = await createClient()

        // 1. Create article
        const { data: article, error: articleError } = await supabase
            .from('articles')
            .insert({
                slug: draft.slug,
                author_id: null, // Unlinked author ID for raw articles
                author_name: draft.author_name,
                category_id: draft.category_id,
                published_at: draft.published_at,
            })
            .select('id')
            .single()

        if (articleError) throw articleError

        // 2. Insert translations (authored in the CMS → canonical, not machine output)
        const translations = draft.translations.map(t => ({
            article_id: article.id,
            language_code: t.language_code,
            title: t.title,
            content: t.content,
            excerpt: t.excerpt,
            is_machine_translated: false,
            source_language_code: null,
        }))

        const { error: transError } = await supabase
            .from('article_translations')
            .insert(translations)

        if (transError) throw transError

        return article
    },

    async update(articleId: string, draft: ArticleDraft) {
        const supabase = await createClient()

        // Update article metadata
        const { error: articleError } = await supabase
            .from('articles')
            .update({
                slug: draft.slug,
                author_name: draft.author_name,
                category_id: draft.category_id,
                published_at: draft.published_at,
            })
            .eq('id', articleId)

        if (articleError) throw articleError

        // Las traducciones automáticas que el editor no modificó se dejan como están
        // (permanentes y marcadas como automáticas). Lo que el editor cambió pasa a
        // ser la versión canónica.
        const { data: current } = await supabase
            .from('article_translations')
            .select('language_code, title, content, excerpt, is_machine_translated')
            .eq('article_id', articleId)
        const unchangedMachine = (t: ArticleDraft['translations'][number]) => {
            const row = current?.find(r => r.language_code === t.language_code)
            return Boolean(row?.is_machine_translated
                && row.title === t.title
                && row.content === t.content
                && (row.excerpt ?? '') === (t.excerpt ?? ''))
        }

        for (const t of draft.translations) {
            if (unchangedMachine(t)) continue
            const { error } = await supabase
                .from('article_translations')
                .upsert({
                    article_id: articleId,
                    language_code: t.language_code,
                    title: t.title,
                    content: t.content,
                    excerpt: t.excerpt,
                    is_machine_translated: false,
                    source_language_code: null,
                }, { onConflict: 'article_id,language_code' })
            if (error) throw error
        }

        return { id: articleId }
    },

    async getById(id: string) {
        const supabase = await createClient()
        const { data, error } = await supabase
            .from('articles')
            .select(`
        id, slug, published_at, category_id, author_name,
        author:authors(id, slug),
        translations:article_translations(*)
      `)
            .eq('id', id)
            .single()

        if (error) throw error
        return data
    },

    async deleteById(id: string) {
        const supabase = await createClient()
        const { error } = await supabase.from('articles').delete().eq('id', id)
        if (error) throw error
    },
}
