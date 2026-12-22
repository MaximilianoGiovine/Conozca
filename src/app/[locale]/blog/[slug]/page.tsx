export const dynamic = 'force-dynamic';

import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { articleService } from '@/features/blog/services/articleService';
import { notFound } from 'next/navigation';
import PageShell from '@/components/magazine/PageShell';
import { DownloadPdfButton } from '@/features/blog/components/DownloadPdfButton';
import { ArticleLanguageBar } from '@/features/blog/components/ArticleLanguageBar';
import { TranslationPending } from '@/features/blog/components/TranslationPending';
import { sanitizeRichHtml } from '@/shared/lib/sanitize-rich-html';
import { absoluteUrl, buildLanguageAlternates, getOgLocale, SITE_URL } from '@/shared/lib/seo';
import { siteConfig } from '@/config/siteConfig';
import { ShareButton } from '@/features/blog/components/ShareButton';
import { ArticleReactions } from '@/features/blog/components/ArticleReactions';
import { ArticleComments } from '@/features/blog/components/ArticleComments';
import { getApprovedComments, getReactionCounts } from '@/features/blog/services/commentService';
import { createFormToken } from '@/shared/lib/request-security';

function stripHtml(html: string): string {
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string, slug: string }> }): Promise<Metadata> {
    const { locale, slug } = await params;
    const article = await articleService.getArticleForReader(slug, locale);

    if (!article || !article.translation) {
        return {};
    }

    const description = article.translation.excerpt?.trim() || stripHtml(article.translation.content).slice(0, 160);
    const path = `/blog/${article.slug}`;
    // Every locale is reachable — missing versions are machine-translated on demand.

    return {
        title: article.translation.title,
        description,
        alternates: {
            canonical: absoluteUrl(locale, path),
            languages: buildLanguageAlternates(path),
        },
        openGraph: {
            title: article.translation.title,
            description,
            locale: getOgLocale(locale),
            siteName: siteConfig.firmName,
            type: 'article',
            url: absoluteUrl(locale, path),
            publishedTime: article.published_at || undefined,
            modifiedTime: article.updated_at || undefined,
            authors: article.author_name ? [article.author_name] : undefined,
        },
        twitter: {
            card: 'summary',
            title: article.translation.title,
            description,
        },
    };
}

export default async function ArticlePage({ params }: { params: Promise<{ locale: string, slug: string }> }) {
    const { locale, slug } = await params;
    const [article, t] = await Promise.all([
        articleService.getArticleForReader(slug, locale),
        getTranslations({ locale, namespace: 'Article' }),
    ]);

    if (!article || !article.translation) {
        notFound();
    }

    const [comments, reactionCounts] = await Promise.all([
        getApprovedComments(article.id),
        getReactionCounts(article.id),
    ]);
    const commentFormToken = createFormToken(`comment:${article.id}`);

    const isMachineTranslated = Boolean(article.translation.is_machine_translated);
    const translationSource = article.translation.source_language_code ?? null;

    const sanitizedContent = sanitizeRichHtml(String(article.translation.content));

    const articleUrl = absoluteUrl(locale, `/blog/${article.slug}`);
    const plainDescription = article.translation.excerpt?.trim() || stripHtml(sanitizedContent).slice(0, 160);

    const articleJsonLd = {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: article.translation.title,
        description: plainDescription,
        datePublished: article.published_at || undefined,
        dateModified: article.updated_at || article.published_at || undefined,
        author: article.author_name ? { '@type': 'Person', name: article.author_name } : { '@type': 'Organization', name: siteConfig.firmName },
        publisher: { '@type': 'Organization', name: siteConfig.firmName, url: SITE_URL },
        mainEntityOfPage: { '@type': 'WebPage', '@id': articleUrl },
    };

    const breadcrumbJsonLd = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
            { '@type': 'ListItem', position: 1, name: siteConfig.firmName, item: SITE_URL },
            { '@type': 'ListItem', position: 2, name: t('breadcrumbBlog'), item: absoluteUrl(locale, '/blog') },
            { '@type': 'ListItem', position: 3, name: article.translation.title, item: articleUrl },
        ],
    };

    const pdfData = {
        title: article.translation.title,
        authorName: article.author_name || null,
        publishedAt: article.published_at || null,
        slug: article.slug,
        content: sanitizedContent,
        categoryName: article.category?.translation?.name || null,
        // El PDF sale en el idioma del texto que se está mostrando (traducido o no).
        locale: article.translation.language_code,
        url: absoluteUrl(article.translation.language_code, `/blog/${article.slug}`),
        machineTranslatedFrom: isMachineTranslated ? translationSource : null,
    };

    return (
        <PageShell>
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(articleJsonLd) }}
            />
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
            />
            {/* Header sticky con botón de descargar */}
            <div className="sticky top-0 z-50 bg-white/95 backdrop-blur-sm border-b border-gray-200 shadow-sm">
                <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
                    <div className="text-sm text-gray-500">
                        {article.category?.translation?.name && (
                            <span className="font-medium">{article.category.translation.name}</span>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        <ShareButton url={articleUrl} title={article.translation.title} variant="compact" />
                        <DownloadPdfButton article={pdfData} />
                    </div>
                </div>
            </div>

            <ArticleLanguageBar
                machineTranslated={isMachineTranslated}
                sourceLanguage={translationSource}
            />
            {article.translationPending && (
                <TranslationPending
                    key={`${article.id}:${locale}`}
                    articleId={article.id}
                    locale={locale}
                    updating={article.translation.language_code === locale}
                />
            )}

            {/* Contenido del artículo */}
            <article lang={article.translation.language_code} className="max-w-4xl mx-auto pt-10 pb-20 px-6">
                <header className="mb-12 text-center">
                    <h1
                        className="text-5xl font-extrabold text-gray-900 mb-6"
                        style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
                    >
                        {article.translation.title}
                    </h1>
                    <div className="flex items-center justify-center space-x-4 text-gray-700">
                        {article.published_at && (
                            <span>{new Date(article.published_at).toLocaleDateString(locale)}</span>
                        )}
                        {article.author_name && (
                            <>
                                <span>•</span>
                                <span>{t('by', { name: article.author_name })}</span>
                            </>
                        )}
                    </div>
                    {article.translation.excerpt && (
                        <p className="text-lg text-gray-600 italic mt-8 border-l-4 border-amber-500 pl-4 text-left">
                            {article.translation.excerpt}
                        </p>
                    )}
                </header>
                <div
                    className={[
                        'prose max-w-none',
                        // APA typography
                        '[&_p]:leading-[2] [&_p]:indent-8 [&_p]:text-left [&_p]:text-base',
                        '[&_h1]:text-center [&_h1]:font-bold [&_h1]:text-base',
                        '[&_h2]:text-left [&_h2]:font-bold [&_h2]:text-base',
                        '[&_h3]:text-left [&_h3]:font-bold [&_h3]:italic [&_h3]:text-base',
                        '[&_blockquote]:pl-12 [&_blockquote]:pr-12 [&_blockquote]:not-italic [&_blockquote]:border-none [&_blockquote]:leading-[2]',
                        '[&_li]:leading-[2]',
                        '[&_img]:block [&_img]:mx-auto [&_img]:my-8 [&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-md',
                        // Cuadros (tablas) importados de Word o creados en el editor
                        '[&_table]:w-full [&_table]:table-auto [&_table]:my-8 [&_td]:[overflow-wrap:anywhere] [&_th]:[overflow-wrap:anywhere] [&_table]:border-collapse [&_table]:text-sm',
                        '[&_td]:border [&_td]:border-gray-400 [&_td]:px-3 [&_td]:py-2 [&_td]:align-top',
                        '[&_th]:border [&_th]:border-gray-400 [&_th]:px-3 [&_th]:py-2 [&_th]:align-top [&_th]:bg-gray-100 [&_th]:font-bold [&_th]:text-left',
                        '[&_td_p]:indent-0 [&_td_p]:leading-normal [&_td_p]:my-1 [&_th_p]:indent-0 [&_th_p]:leading-normal [&_th_p]:my-1',
                        '[&_td_img]:my-2 [&_th_img]:my-2',
                        'text-gray-800',
                    ].join(' ')}
                    style={{ fontFamily: 'Georgia, "Times New Roman", Times, serif', fontSize: '12pt' }}
                    dangerouslySetInnerHTML={{ __html: sanitizedContent }}
                />

                {/* Reacciones y compartir */}
                <div lang={locale} className="mt-16 flex flex-col gap-6 border-y border-gray-200 py-8 sm:flex-row sm:items-end sm:justify-between">
                    <ArticleReactions articleId={article.id} initialCounts={reactionCounts} />
                    <ShareButton url={articleUrl} title={article.translation.title} />
                </div>

                <div lang={locale} className="mt-12">
                    <ArticleComments
                        articleId={article.id}
                        initialComments={comments}
                        formToken={commentFormToken}
                        locale={locale}
                    />
                </div>
            </article>
        </PageShell>
    );
}

