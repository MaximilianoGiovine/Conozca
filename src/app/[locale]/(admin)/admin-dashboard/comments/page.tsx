import { cmsService } from '@/features/cms/services/cmsService'
import { CommentModeration } from '@/features/cms/components/comments/CommentModeration'

export const dynamic = 'force-dynamic'

export const metadata = { title: 'Moderación · CMS Conozca' }

export default async function CommentsPage() {
    const comments = await cmsService.getComments()
    const pending = comments.filter(c => !c.is_approved && !c.is_spam).length
    const spam = comments.filter(c => c.is_spam).length

    return (
        <div className="p-6 md:p-8 max-w-4xl mx-auto space-y-6">
            <div>
                <h1 className="text-2xl font-bold text-white">Moderación de comentarios</h1>
                <p className="text-gray-500 text-sm mt-1">
                    {pending > 0 ? `${pending} comentarios pendientes de aprobación` : 'Sin comentarios pendientes'}
                    {spam > 0 ? ` · ${spam} retenidos como spam` : ''}
                </p>
                <p className="text-gray-600 text-xs mt-1">
                    Los comentarios de los lectores no se publican hasta que los aprobás. Los que el filtro antispam detecta quedan en la pestaña Spam.
                </p>
            </div>
            <CommentModeration initialComments={comments} />
        </div>
    )
}
