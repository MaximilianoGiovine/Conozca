'use client'
import { useRef, useState } from 'react'
import { Upload, FileText, Loader2, AlertTriangle } from 'lucide-react'
import { finalizeImportedHtml } from '../../lib/docx/finalizeImport'
import type { DrawingModel } from '../../lib/docx/drawingModel'

interface Props {
    onImport: (data: { title: string; html: string; excerpt: string }) => void
}

export function ArticleImporter({ onImport }: Props) {
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [dragging, setDragging] = useState(false)
    const [status, setStatus] = useState<string | null>(null)
    const [warnings, setWarnings] = useState<string[]>([])
    const inputRef = useRef<HTMLInputElement>(null)

    async function processFile(file: File) {
        if (loading) return
        setLoading(true)
        setError(null)
        setWarnings([])
        setStatus('Leyendo el documento…')
        try {
            const formData = new FormData()
            formData.append('file', file)

            const res = await fetch('/api/cms/parse-doc', { method: 'POST', body: formData })
            const data = await res.json().catch(() => ({ error: 'Respuesta inválida del servidor' }))

            if (!res.ok) throw new Error(data.error ?? 'Error al parsear el archivo')

            // Imágenes, esquemas y formato de tablas: se procesan y suben desde el navegador
            const { html, warnings: clientWarnings } = await finalizeImportedHtml(
                data.html as string,
                (data.drawings ?? []) as DrawingModel[],
                ({ done, total }) => setStatus(total ? `Subiendo imágenes y esquemas (${done}/${total})…` : 'Procesando…'),
            )
            setWarnings([...(data.warnings ?? []), ...clientWarnings])
            onImport({ title: data.title, html, excerpt: data.excerpt })
        } catch (e: any) {
            setError(e.message)
        } finally {
            setLoading(false)
            setStatus(null)
        }
    }

    function handleDrop(e: React.DragEvent) {
        e.preventDefault()
        setDragging(false)
        const file = e.dataTransfer.files[0]
        if (file) processFile(file)
    }

    return (
        <div className="space-y-3">
            <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">Importar documento</p>
            <div
                className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${dragging ? 'border-amber-400 bg-amber-500/10' : 'border-gray-700 hover:border-gray-600 hover:bg-gray-800/50'
                    }`}
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
            >
                {loading ? (
                    <div className="flex items-center justify-center gap-2 text-amber-400">
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span className="text-sm">{status ?? 'Procesando archivo...'}</span>
                    </div>
                ) : (
                    <>
                        <Upload className="w-8 h-8 text-gray-500 mx-auto mb-2" />
                        <p className="text-gray-400 text-sm mb-1">Arrastrá o hacé clic para subir</p>
                        <p className="text-gray-600 text-xs">.docx · .txt — se importan tablas, imágenes y esquemas</p>
                    </>
                )}
            </div>
            <input
                ref={inputRef}
                type="file"
                accept=".docx,.txt"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) processFile(f) }}
            />
            {warnings.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 space-y-1">
                    {warnings.map((w, i) => (
                        <p key={i} className="text-amber-300 text-xs flex items-start gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                            {w}
                        </p>
                    ))}
                </div>
            )}
            {error && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-3">
                    <p className="text-red-400 text-sm flex items-center gap-2">
                        <FileText className="w-4 h-4 flex-shrink-0" />
                        {error}
                    </p>
                </div>
            )}
        </div>
    )
}
