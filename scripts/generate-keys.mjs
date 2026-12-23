#!/usr/bin/env node
// Genera JWT_SECRET y las claves anon y service_role que se firman con él.
// Las tres van siempre juntas: si cambia una, hay que cambiar todas.
//
//   node scripts/generate-keys.mjs                  Genera las claves en un archivo privado
//   node scripts/generate-keys.mjs --copiar NOMBRE  Copia un valor al portapapeles (macOS)
//
// Nunca muestra los valores en pantalla ni los guarda dentro del repositorio.
import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const DIR = join(homedir(), '.conozca-claves')
const FILE = join(DIR, 'claves.env')
const NAMES = ['JWT_SECRET', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const sign = (secret, data) => createHmac('sha256', secret).update(data).digest('base64url')

function createKey(secret, role) {
    const data = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role, iss: 'supabase' })}`
    return `${data}.${sign(secret, data)}`
}

/** Lee el archivo y comprueba que las dos claves correspondan al secreto. */
function load() {
    const values = Object.fromEntries(readFileSync(FILE, 'utf8').split('\n')
        .filter(line => /^[A-Z_]+=/.test(line))
        .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]))
    for (const [name, role] of [[NAMES[1], 'anon'], [NAMES[2], 'service_role']]) {
        if (!values.JWT_SECRET || values[name] !== createKey(values.JWT_SECRET, role)) {
            throw new Error(`${name} no corresponde a JWT_SECRET en ${FILE}`)
        }
    }
    return values
}

function fail(message) {
    console.error(`✗ ${message}`)
    process.exit(1)
}

const [option, name] = process.argv.slice(2)
if (option === '--copiar') {
    if (!NAMES.includes(name)) fail(`Indicá cuál: ${NAMES.join(', ')}`)
    if (!existsSync(FILE)) fail('Todavía no hay claves: ejecutá primero el script sin opciones.')
    try {
        execFileSync('pbcopy', { input: load()[name] })
    } catch (e) {
        fail(e.message)
    }
    console.log(`✓ ${name} copiada al portapapeles`)
} else if (option) {
    fail(`Opción desconocida: ${option}`)
} else {
    // No se pisan: podrían ser las que ya están en uso en el servidor.
    if (existsSync(FILE)) fail(`Ya hay claves en ${FILE}. Para generar otras, primero renombrá ese archivo.`)
    const secret = randomBytes(32).toString('hex')
    mkdirSync(DIR, { recursive: true, mode: 0o700 })
    writeFileSync(FILE, [
        `JWT_SECRET=${secret}`,
        `NEXT_PUBLIC_SUPABASE_ANON_KEY=${createKey(secret, 'anon')}`,
        `SUPABASE_SERVICE_ROLE_KEY=${createKey(secret, 'service_role')}`,
        '',
    ].join('\n'), { mode: 0o600, flag: 'wx' })
    load()
    console.log(`✓ Claves generadas y comprobadas entre sí. Quedaron en ${FILE}`)
    console.log('\nPara pegarlas en el servidor, copiá de a una:')
    for (const n of NAMES) console.log(`  node scripts/generate-keys.mjs --copiar ${n}`)
}
