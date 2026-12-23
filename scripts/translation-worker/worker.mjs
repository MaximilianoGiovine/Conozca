#!/usr/bin/env node
// Worker de traducción de Conozca: corre en una computadora con Ollama y traduce
// los artículos con un modelo local (translategemma). Ver README.md.
//
// Pide trabajo al sitio por HTTPS (no hace falta abrir puertos), traduce bloque por
// bloque y devuelve el resultado. El avance queda en disco: si se corta, retoma.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { translateHtml } from './html.mjs'

const HOME = process.env.CONOZCA_WORKER_HOME || join(homedir(), '.conozca-translation-worker')
const CONFIG = join(HOME, 'config.env')
if (existsSync(CONFIG)) process.loadEnvFile(CONFIG) // no pisa variables ya definidas

const SITE = (process.env.CONOZCA_URL || 'https://conozca.org').replace(/\/+$/, '')
const TOKEN = process.env.TRANSLATION_WORKER_TOKEN || ''
const OLLAMA = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '')
const MODEL = process.env.OLLAMA_MODEL || 'translategemma:12b'
const BACKLOG = process.argv.includes('--backlog') || process.env.TRANSLATE_BACKLOG === 'true'
const ONCE = process.argv.includes('--once')

const IDLE_MS = 20_000
const ERROR_MS = 60_000
const HEARTBEAT_MS = 30_000
const MAX_TEXT_CHARS = 3_500

const LANGUAGES = {
    es: ['Spanish', 'es'],
    en: ['English', 'en'],
    fr: ['French', 'fr'],
    pt: ['Portuguese', 'pt-BR'],
}

const log = (...args) => console.log(new Date().toLocaleString('es-AR', { hour12: false }), ...args)
const sleep = ms => new Promise(r => setTimeout(r, ms))

/** El modelo respondió algo inservible para ese texto (no es un problema de conexión). */
class BadOutput extends Error { name = 'BadOutput' }

async function site(body) {
    const res = await fetch(`${SITE}/api/translation-worker`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify(body),
        redirect: 'error', // nunca reenviar el token a otra dirección
        signal: AbortSignal.timeout(60_000),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data) {
        const error = new Error(`el sitio respondió ${res.status}${data?.error ? ` (${data.error})` : ''}`)
        error.status = res.status
        throw error
    }
    return data
}

/** Formato de instrucción con el que se entrenó TranslateGemma. */
function prompt(text, source, target) {
    const [from, fromCode] = LANGUAGES[source]
    const [to, toCode] = LANGUAGES[target]
    return `You are a professional ${from} (${fromCode}) to ${to} (${toCode}) translator. Your goal is to accurately convey the meaning and nuances of the original ${from} text while adhering to ${to} grammar, vocabulary, and cultural sensitivities.
Produce only the ${to} translation, without any additional explanations or commentary. Please translate the following ${from} text into ${to}:


${text}`
}

async function generate(text, source, target, temperature) {
    // En streaming: una respuesta larga en CPU tarda más que el timeout de fetch.
    const res = await fetch(`${OLLAMA}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: MODEL,
            stream: true,
            keep_alive: '10m',
            messages: [{ role: 'user', content: prompt(text, source, target) }],
            options: { temperature, num_ctx: 4096, num_predict: Math.min(2_400, 80 + text.length) },
        }),
    })
    if (!res.ok) throw new Error(`Ollama respondió ${res.status}: ${(await res.text()).slice(0, 200)}`)

    const decoder = new TextDecoder()
    let buffer = '', output = '', done = null
    const read = line => {
        if (!line.trim()) return
        const data = JSON.parse(line)
        if (data.error) throw new Error(`Ollama: ${data.error}`)
        output += data.message?.content ?? ''
        if (data.done) done = data.done_reason
    }
    for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop()
        lines.forEach(read)
    }
    read(buffer)
    if (!done) throw new Error('Ollama cortó la respuesta')
    if (done !== 'stop') throw new BadOutput('traducción cortada')
    return clean(text, output)
}

function clean(source, output) {
    let text = output.replace(/\s+/g, ' ').trim()
    // El modelo suele cerrar con punto los títulos que no lo llevan.
    if (text.endsWith('.') && !text.endsWith('..') && !/[.!?…:;][)\]"”»’]*$/.test(source)) text = text.slice(0, -1)
    if (!text) throw new BadOutput('traducción vacía')
    if (source.length > 60 && (text.length < source.length * 0.35 || text.length > source.length * 2.5)) {
        throw new BadOutput('largo de traducción inverosímil')
    }
    return text
}

/** Parte textos muy largos por oraciones. */
export function splitSentences(text, max = MAX_TEXT_CHARS) {
    const parts = []
    let current = ''
    for (const sentence of text.match(/[\s\S]+?(?:[.!?…]["”»’)]*\s+|$)/g) ?? [text]) {
        if (current && current.length + sentence.length > max) { parts.push(current.trim()); current = '' }
        current += sentence
    }
    if (current.trim()) parts.push(current.trim())
    return parts
}

/** Traductor con memoria en disco: cada bloque se guarda apenas sale. */
function createTranslator(job) {
    mkdirSync(HOME, { recursive: true, mode: 0o700 })
    const file = join(HOME, `progreso-${job.articleId}-${job.locale}.json`)
    let cache = {}
    try { cache = JSON.parse(readFileSync(file, 'utf8')) } catch { /* sin avance previo */ }
    let blocks = 0

    async function one(text, marked) {
        const key = createHash('sha256').update(`${MODEL}\0${job.sourceLocale}\0${text}`).digest('hex').slice(0, 24)
        if (cache[key]) return cache[key]
        let result
        try {
            result = await generate(text, job.sourceLocale, job.locale, 0)
        } catch (e) {
            // Con marcadores hay un plan B más barato (por tramos): no se insiste.
            if (!(e instanceof BadOutput) || marked) throw e
            result = await generate(text, job.sourceLocale, job.locale, 0.4)
        }
        cache[key] = result
        writeFileSync(`${file}.tmp`, JSON.stringify(cache), { mode: 0o600 })
        renameSync(`${file}.tmp`, file)
        if (++blocks % 10 === 0) log(`  ${blocks} bloques traducidos`)
        return result
    }
    return {
        async translate(text, { marked = false } = {}) {
            if (marked) return one(text, true)
            const out = []
            for (const part of splitSentences(text)) out.push(await one(part, false))
            return out.join(' ')
        },
        finish: () => rmSync(file, { force: true }),
    }
}

async function run(job) {
    const id = { articleId: job.articleId, locale: job.locale }
    const started = Date.now()
    log(`→ "${job.title}" (${job.sourceLocale} → ${job.locale}, ${job.content.length} caracteres${job.requested ? ', pedido por un lector' : ''})`)
    const heartbeat = setInterval(() => site({ action: 'heartbeat', ...id }).catch(() => {}), HEARTBEAT_MS)
    try {
        const translator = createTranslator(job)
        const plain = text => text.trim() ? translator.translate(text.replace(/\s+/g, ' ').trim()) : ''
        const title = await plain(job.title)
        const excerpt = await plain(job.excerpt)
        const content = await translateHtml(job.content, translator.translate)
        // Si el sitio no responde justo ahora, se insiste: el trabajo ya está hecho.
        for (let attempt = 1; ; attempt++) {
            try {
                await site({ action: 'complete', ...id, sourceHash: job.sourceHash, title, excerpt, content })
                break
            } catch (e) {
                if ((e.status && e.status < 500) || attempt >= 5) throw e
                await sleep(attempt * 10_000)
            }
        }
        translator.finish()
        log(`✓ guardado en ${Math.round((Date.now() - started) / 60_000)} min`)
    } catch (e) {
        // Una traducción inservible se informa; los cortes de red u Ollama se reintentan solos.
        if (e instanceof BadOutput || [400, 413, 422].includes(e.status)) {
            await site({ action: 'fail', ...id, error: e.message }).catch(() => {})
        }
        throw e
    } finally {
        clearInterval(heartbeat)
    }
}

async function checkSetup() {
    const url = new URL(SITE)
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
        throw new Error('CONOZCA_URL tiene que ser https:// para no exponer el token')
    }
    if (TOKEN.length < 32) throw new Error(`Falta TRANSLATION_WORKER_TOKEN (32 caracteres o más) en ${CONFIG}`)
}

/** Solo se toma trabajo si el modelo está disponible. */
async function checkModel() {
    const res = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(10_000) })
        .catch(() => { throw new Error('Ollama no responde: abrí la app de Ollama') })
    const { models = [] } = await res.json()
    if (!models.some(m => m.name === MODEL)) throw new Error(`Falta el modelo: ollama pull ${MODEL}`)
}

async function main() {
    await checkSetup()
    log(`Worker de traducción: ${MODEL} → ${SITE}${BACKLOG ? ' (incluye artículos viejos)' : ''}`)
    let lastError = ''
    for (;;) {
        try {
            await checkModel()
            const { job } = await site({ action: 'claim', backlog: BACKLOG })
            lastError = ''
            if (job) await run(job)
            else if (ONCE) log('No hay nada para traducir')
            if (ONCE) return
            if (!job) await sleep(IDLE_MS)
        } catch (e) {
            const message = e.cause?.code ? `${e.message} (${e.cause.code})` : e.message
            if (message !== lastError) log(`✗ ${message}`)
            lastError = message
            if (ONCE) { process.exitCode = 1; return }
            await sleep(ERROR_MS)
        }
    }
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0))
main().catch(e => { log(`✗ ${e.message}`); process.exit(1) })
