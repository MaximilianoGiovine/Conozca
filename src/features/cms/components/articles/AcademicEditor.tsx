'use client'
import { useEffect, useRef, useState } from 'react'
import { useEditor, EditorContent, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import TextAlign from '@tiptap/extension-text-align'
import Typography from '@tiptap/extension-typography'
import Link from '@tiptap/extension-link'
import Image from '@tiptap/extension-image'
import {
    Bold, Italic, AlignLeft, AlignCenter, AlignRight, AlignJustify,
    Heading1, Heading2, Heading3, List, ListOrdered, Quote, Link as LinkIcon,
    Undo, Redo, ImagePlus, Loader2, Table as TableIcon, Rows3, Columns3, Trash2, Merge, Split, PaintBucket
} from 'lucide-react'
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table'
import { uploadArticleImage as uploadImage, IMAGE_SIZES } from '../../lib/uploadArticleImage'

/** Imagen con srcset/sizes y carga diferida, para que el artículo público cargue rápido. */
const ArticleImage = Image.extend({
    addAttributes() {
        return {
            ...this.parent?.(),
            srcset: { default: null },
            sizes: { default: null },
            width: { default: null },
            height: { default: null },
            loading: { default: 'lazy' },
            decoding: { default: 'async' },
        }
    },
})


/**
 * Atributos de formato de celda que se conservan al importar desde Word:
 * color de fondo, color de texto y alineación vertical.
 */
const cellFormatAttributes = {
    backgroundColor: {
        default: null,
        parseHTML: (el: HTMLElement) => el.style.backgroundColor || null,
        renderHTML: (attrs: Record<string, any>) => attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {},
    },
    textColor: {
        default: null,
        parseHTML: (el: HTMLElement) => el.style.color || null,
        renderHTML: (attrs: Record<string, any>) => attrs.textColor ? { style: `color: ${attrs.textColor}` } : {},
    },
    verticalAlign: {
        default: null,
        parseHTML: (el: HTMLElement) => ['middle', 'bottom'].includes(el.style.verticalAlign) ? el.style.verticalAlign : null,
        renderHTML: (attrs: Record<string, any>) => attrs.verticalAlign ? { style: `vertical-align: ${attrs.verticalAlign}` } : {},
    },
}
const ArticleTableCell = TableCell.extend({
    addAttributes() { return { ...this.parent?.(), ...cellFormatAttributes } },
})
const ArticleTableHeader = TableHeader.extend({
    addAttributes() { return { ...this.parent?.(), ...cellFormatAttributes } },
})

const CELL_COLORS = ['#FFFFFF', '#F2F2F2', '#D9E2F3', '#E2EFD9', '#FFF2CC', '#FBE4D5', '#4472C4', '#1F3864']

function altFromFilename(name: string) {
    return name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim()
}

interface Props {
    content: string
    onChange: (html: string) => void
    placeholder?: string
}

interface ToolbarBtnProps {
    onClick: () => void
    active: boolean
    children: React.ReactNode
    title: string
}

function ToolbarBtn({ onClick, active, children, title }: ToolbarBtnProps) {
    return (
        <button
            type="button"
            onClick={onClick}
            title={title}
            className={`p-1.5 rounded hover:bg-gray-700 transition-colors ${active ? 'bg-gray-700 text-amber-400' : 'text-gray-400'}`}
        >
            {children}
        </button>
    )
}

export function AcademicEditor({ content, onChange, placeholder }: Props) {
    const fileInputRef = useRef<HTMLInputElement>(null)
    const editorRef = useRef<Editor | null>(null)
    const [uploading, setUploading] = useState(0)
    const [uploadMsg, setUploadMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null)

    async function insertImages(files: File[], pos?: number) {
        const images = files.filter(f => f.type.startsWith('image/'))
        if (!images.length) return
        setUploadMsg(null)
        for (const file of images) {
            setUploading(n => n + 1)
            try {
                const { data, originalBytes, finalBytes } = await uploadImage(file)
                const ed = editorRef.current
                if (!ed) return
                const alt = window.prompt('Texto alternativo de la imagen (describe su contenido):', altFromFilename(file.name)) ?? ''
                const node = {
                    type: 'image',
                    attrs: {
                        src: data.src,
                        srcset: data.srcset,
                        sizes: data.srcset ? IMAGE_SIZES : null,
                        width: data.width,
                        height: data.height,
                        alt,
                    },
                }
                const chain = ed.chain().focus()
                if (pos !== undefined && pos <= ed.state.doc.content.size) chain.insertContentAt(pos, node)
                else chain.insertContent(node)
                chain.run()
                const kb = (n: number) => `${Math.round(n / 1024)} KB`
                setUploadMsg({ type: 'ok', text: `Imagen optimizada: ${kb(originalBytes)} → ${kb(finalBytes)}` })
            } catch (e: any) {
                setUploadMsg({ type: 'error', text: e.message ?? 'Error al subir la imagen' })
            } finally {
                setUploading(n => n - 1)
            }
        }
    }

    const editor = useEditor({
        extensions: [
            // StarterKit v3 ya trae Link: se desactiva acá para usar la configuración propia de abajo
            StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: false }),
            TextAlign.configure({ types: ['heading', 'paragraph'] }),
            Typography,
            Link.configure({ openOnClick: false }),
            ArticleImage,
            Table.configure({ resizable: false }),
            TableRow,
            ArticleTableHeader,
            ArticleTableCell,
        ],
        content,
        editorProps: {
            attributes: {
                class: 'academic-editor-content focus:outline-none min-h-[400px]',
            },
            handlePaste: (_view, event) => {
                const files = Array.from(event.clipboardData?.files ?? [])
                if (!files.some(f => f.type.startsWith('image/'))) return false
                event.preventDefault()
                void insertImages(files)
                return true
            },
            handleDrop: (view, event, _slice, moved) => {
                if (moved) return false
                const files = Array.from(event.dataTransfer?.files ?? [])
                if (!files.some(f => f.type.startsWith('image/'))) return false
                event.preventDefault()
                const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
                void insertImages(files, pos)
                return true
            },
        },
        onUpdate: ({ editor }) => {
            onChange(editor.getHTML())
        },
    })

    useEffect(() => {
        editorRef.current = editor
    }, [editor])

    // Contenido reemplazado desde afuera (importar un Word, cambiar de idioma): se carga en el editor
    useEffect(() => {
        if (!editor || editor.isDestroyed) return
        if (content !== editor.getHTML()) editor.commands.setContent(content || '', { emitUpdate: false })
    }, [content, editor])

    const [showColors, setShowColors] = useState(false)

    if (!editor) return null

    return (
        <div className="border border-gray-700 rounded-xl overflow-hidden bg-gray-850">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center gap-0.5 p-2 bg-gray-800 border-b border-gray-700">
                <ToolbarBtn onClick={() => editor.chain().focus().toggleBold().run()} active={editor.isActive('bold')} title="Bold">
                    <Bold className="w-4 h-4" />
                </ToolbarBtn>
                <ToolbarBtn onClick={() => editor.chain().focus().toggleItalic().run()} active={editor.isActive('italic')} title="Italic">
                    <Italic className="w-4 h-4" />
                </ToolbarBtn>
                <div className="w-px h-5 bg-gray-700 mx-1" />
                <ToolbarBtn onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()} active={editor.isActive('heading', { level: 1 })} title="Título H1">
                    <Heading1 className="w-4 h-4" />
                </ToolbarBtn>
                <ToolbarBtn onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} active={editor.isActive('heading', { level: 2 })} title="Subtítulo H2">
                    <Heading2 className="w-4 h-4" />
                </ToolbarBtn>
                <ToolbarBtn onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} active={editor.isActive('heading', { level: 3 })} title="Subtítulo H3">
                    <Heading3 className="w-4 h-4" />
                </ToolbarBtn>
                <div className="w-px h-5 bg-gray-700 mx-1" />
                <ToolbarBtn onClick={() => editor.chain().focus().setTextAlign('left').run()} active={editor.isActive({ textAlign: 'left' })} title="Alinear izquierda">
                    <AlignLeft className="w-4 h-4" />
                </ToolbarBtn>
                <ToolbarBtn onClick={() => editor.chain().focus().setTextAlign('center').run()} active={editor.isActive({ textAlign: 'center' })} title="Centrar">
                    <AlignCenter className="w-4 h-4" />
                </ToolbarBtn>
                <ToolbarBtn onClick={() => editor.chain().focus().setTextAlign('right').run()} active={editor.isActive({ textAlign: 'right' })} title="Alinear derecha">
                    <AlignRight className="w-4 h-4" />
                </ToolbarBtn>
                <ToolbarBtn onClick={() => editor.chain().focus().setTextAlign('justify').run()} active={editor.isActive({ textAlign: 'justify' })} title="Justificar">
                    <AlignJustify className="w-4 h-4" />
                </ToolbarBtn>
                <div className="w-px h-5 bg-gray-700 mx-1" />
                <ToolbarBtn onClick={() => editor.chain().focus().toggleBulletList().run()} active={editor.isActive('bulletList')} title="Lista">
                    <List className="w-4 h-4" />
                </ToolbarBtn>
                <ToolbarBtn onClick={() => editor.chain().focus().toggleOrderedList().run()} active={editor.isActive('orderedList')} title="Lista numerada">
                    <ListOrdered className="w-4 h-4" />
                </ToolbarBtn>
                <ToolbarBtn onClick={() => editor.chain().focus().toggleBlockquote().run()} active={editor.isActive('blockquote')} title="Cita">
                    <Quote className="w-4 h-4" />
                </ToolbarBtn>
                <div className="w-px h-5 bg-gray-700 mx-1" />
                <ToolbarBtn onClick={() => fileInputRef.current?.click()} active={false} title="Insertar imagen (también podés pegarla o arrastrarla)">
                    {uploading > 0 ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
                </ToolbarBtn>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={e => {
                        const files = Array.from(e.target.files ?? [])
                        e.target.value = ''
                        void insertImages(files)
                    }}
                />
                <div className="w-px h-5 bg-gray-700 mx-1" />
                <ToolbarBtn onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()} active={false} title="Insertar cuadro (tabla)">
                    <TableIcon className="w-4 h-4" />
                </ToolbarBtn>
                {editor.isActive('table') && (
                    <>
                        <ToolbarBtn onClick={() => editor.chain().focus().addRowAfter().run()} active={false} title="Agregar fila debajo">
                            <Rows3 className="w-4 h-4" />
                        </ToolbarBtn>
                        <ToolbarBtn onClick={() => editor.chain().focus().addColumnAfter().run()} active={false} title="Agregar columna a la derecha">
                            <Columns3 className="w-4 h-4" />
                        </ToolbarBtn>
                        <ToolbarBtn onClick={() => editor.chain().focus().mergeCells().run()} active={false} title="Combinar celdas seleccionadas">
                            <Merge className="w-4 h-4" />
                        </ToolbarBtn>
                        <ToolbarBtn onClick={() => editor.chain().focus().splitCell().run()} active={false} title="Dividir celda">
                            <Split className="w-4 h-4" />
                        </ToolbarBtn>
                        <ToolbarBtn onClick={() => editor.chain().focus().toggleHeaderRow().run()} active={false} title="Fila de encabezado">
                            <span className="text-[10px] font-bold w-4 h-4 inline-flex items-center justify-center">TH</span>
                        </ToolbarBtn>
                        <div className="relative">
                            <ToolbarBtn onClick={() => setShowColors(v => !v)} active={showColors} title="Color de fondo de la celda">
                                <PaintBucket className="w-4 h-4" />
                            </ToolbarBtn>
                            {showColors && (
                                <div className="absolute z-20 top-full left-0 mt-1 flex gap-1 p-1.5 bg-gray-800 border border-gray-700 rounded-lg shadow-lg">
                                    {CELL_COLORS.map(c => (
                                        <button
                                            key={c}
                                            type="button"
                                            title={c}
                                            className="w-5 h-5 rounded border border-gray-600"
                                            style={{ backgroundColor: c }}
                                            onClick={() => {
                                                const dark = c === '#4472C4' || c === '#1F3864'
                                                editor.chain().focus()
                                                    .setCellAttribute('backgroundColor', c === '#FFFFFF' ? null : c)
                                                    .setCellAttribute('textColor', dark ? '#FFFFFF' : null)
                                                    .run()
                                                setShowColors(false)
                                            }}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>
                        <ToolbarBtn onClick={() => editor.chain().focus().deleteRow().run()} active={false} title="Eliminar fila">
                            <span className="text-[10px] font-bold w-4 h-4 inline-flex items-center justify-center">−F</span>
                        </ToolbarBtn>
                        <ToolbarBtn onClick={() => editor.chain().focus().deleteColumn().run()} active={false} title="Eliminar columna">
                            <span className="text-[10px] font-bold w-4 h-4 inline-flex items-center justify-center">−C</span>
                        </ToolbarBtn>
                        <ToolbarBtn onClick={() => editor.chain().focus().deleteTable().run()} active={false} title="Eliminar cuadro">
                            <Trash2 className="w-4 h-4" />
                        </ToolbarBtn>
                    </>
                )}
                <div className="w-px h-5 bg-gray-700 mx-1" />
                <ToolbarBtn onClick={() => editor.chain().focus().undo().run()} active={false} title="Deshacer">
                    <Undo className="w-4 h-4" />
                </ToolbarBtn>
                <ToolbarBtn onClick={() => editor.chain().focus().redo().run()} active={false} title="Rehacer">
                    <Redo className="w-4 h-4" />
                </ToolbarBtn>
            </div>

            {(uploading > 0 || uploadMsg) && (
                <div className={`px-3 py-1.5 text-xs border-b border-gray-700 ${uploadMsg?.type === 'error' && !uploading ? 'bg-red-500/10 text-red-400' : 'bg-gray-800 text-gray-400'}`}>
                    {uploading > 0 ? 'Comprimiendo y subiendo imagen…' : uploadMsg?.text}
                </div>
            )}

            {/* Editor Area */}
            <div className="p-6 bg-white text-gray-900 academic-editor-wrapper">
                {!editor.getText() && placeholder && (
                    <p className="absolute text-gray-400 pointer-events-none font-libre-baskerville">{placeholder}</p>
                )}
                <EditorContent editor={editor} />
            </div>

            {/* Academic editor styles */}
            <style jsx global>{`
        @import url('https://fonts.googleapis.com/css2?family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&family=Playfair+Display:wght@700;900&display=swap');

        .academic-editor-wrapper .academic-editor-content {
          font-family: 'Libre Baskerville', Georgia, serif;
          font-size: 1rem;
          line-height: 1.8;
          color: #1a1a1a;
        }

        .academic-editor-wrapper .academic-editor-content h1 {
          font-family: 'Playfair Display', Georgia, serif;
          font-size: 2rem;
          font-weight: 900;
          line-height: 1.2;
          margin-bottom: 0.75rem;
          color: #111;
          border-bottom: 2px solid #d97706;
          padding-bottom: 0.5rem;
        }

        .academic-editor-wrapper .academic-editor-content h2 {
          font-family: 'Playfair Display', Georgia, serif;
          font-size: 1.4rem;
          font-weight: 700;
          margin-top: 2rem;
          margin-bottom: 0.75rem;
          color: #222;
        }

        .academic-editor-wrapper .academic-editor-content h3 {
          font-family: 'Libre Baskerville', Georgia, serif;
          font-size: 1.1rem;
          font-weight: 700;
          font-style: italic;
          margin-top: 1.5rem;
          margin-bottom: 0.5rem;
          color: #333;
        }

        .academic-editor-wrapper .academic-editor-content p {
          margin-bottom: 1.5em;
          text-align: justify;
          text-indent: 2em;
        }

        .academic-editor-wrapper .academic-editor-content p:first-of-type,
        .academic-editor-wrapper .academic-editor-content h1 + p,
        .academic-editor-wrapper .academic-editor-content h2 + p,
        .academic-editor-wrapper .academic-editor-content h3 + p {
          text-indent: 0;
        }

        .academic-editor-wrapper .academic-editor-content blockquote {
          border-left: 3px solid #d97706;
          padding: 0.5rem 1rem;
          margin: 1.5rem 2rem;
          font-style: italic;
          color: #555;
          background: #fefce8;
        }

        .academic-editor-wrapper .academic-editor-content ul,
        .academic-editor-wrapper .academic-editor-content ol {
          padding-left: 2rem;
          margin-bottom: 1.5em;
        }

        .academic-editor-wrapper .academic-editor-content li {
          margin-bottom: 0.4em;
        }

        .academic-editor-wrapper .academic-editor-content img {
          display: block;
          max-width: 100%;
          height: auto;
          margin: 1.5rem auto;
          border-radius: 0.375rem;
        }

        .academic-editor-wrapper .academic-editor-content img.ProseMirror-selectednode {
          outline: 3px solid #d97706;
        }

        .academic-editor-wrapper .academic-editor-content table {
          border-collapse: collapse;
          width: 100%;
          margin: 1.5rem 0;
          table-layout: auto;
        }

        .academic-editor-wrapper .academic-editor-content td,
        .academic-editor-wrapper .academic-editor-content th {
          border: 1px solid #9ca3af;
          padding: 0.4rem 0.6rem;
          vertical-align: top;
          position: relative;
          min-width: 2em;
        }

        .academic-editor-wrapper .academic-editor-content th {
          font-weight: 700;
          background: #f3f4f6;
        }

        .academic-editor-wrapper .academic-editor-content td p,
        .academic-editor-wrapper .academic-editor-content th p {
          margin: 0;
          text-indent: 0;
          text-align: left;
          font-size: 0.9rem;
          line-height: 1.5;
        }

        .academic-editor-wrapper .academic-editor-content .selectedCell::after {
          content: '';
          position: absolute;
          inset: 0;
          background: rgba(217, 119, 6, 0.15);
          pointer-events: none;
        }
      `}</style>
        </div>
    )
}
