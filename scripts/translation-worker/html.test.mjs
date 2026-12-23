import assert from 'node:assert/strict'
import test from 'node:test'
import { translateHtml } from './html.mjs'

const upper = async t => t.toUpperCase()
const run = async (html, translate = upper) => {
    const sent = []
    const out = await translateHtml(html, (t, o) => { sent.push(t); return translate(t, o) })
    return { out, sent }
}

test('conserva etiquetas, atributos, tablas e imágenes', async () => {
    const { out } = await run('<h2 style="text-align: center">hola</h2><table><tr><td colspan="2"><p>una celda</p></td></tr></table><img src="a>b.png" alt="x"><p>1998</p>')
    assert.equal(out, '<h2 style="text-align: center">HOLA</h2><table><tr><td colspan="2"><p>UNA CELDA</p></td></tr></table><img src="a>b.png" alt="x"><p>1998</p>')
})
test('manda el formato interno como marcadores y lo restaura', async () => {
    const { out, sent } = await run('<p>ver <a href="/x">este <em>texto</em></a> aquí</p>')
    assert.deepEqual(sent, ['ver [1]este [2]texto[/2][/1] aquí'])
    assert.equal(out, '<p>VER <a href="/x">ESTE <em>TEXTO</em></a> AQUÍ</p>')
})
test('no confunde citas numeradas con marcadores', async () => {
    const { out, sent } = await run('<p>dice [1] que <em>sí</em> vino</p>')
    assert.equal(sent[0], 'dice [1] que [2]sí[/2] vino')
    assert.equal(out, '<p>DICE [1] QUE <em>SÍ</em> VINO</p>')
})
test('si el modelo pierde un marcador, traduce por tramos', async () => {
    const { out } = await run('<p>uno <strong>dos</strong> tres</p>', async (t, o) => o?.marked ? 'ROTO [1]' : t.toUpperCase())
    assert.equal(out, '<p>UNO <strong>DOS</strong> TRES</p>')
})
test('formato que envuelve, vacío, contiguo o mal anidado', async () => {
    assert.deepEqual((await run('<p><strong>todo junto</strong></p>')).sent, ['todo junto'])
    assert.equal((await run('<p><b>uno</b><b> dos</b><i></i></p>')).out, '<p><b>UNO DOS</b></p>')
    assert.equal((await run('<p><b>uno</b> y <i>dos</i></p>')).out, '<p><b>UNO</b> Y <i>DOS</i></p>')
    assert.equal((await run('<p><b>uno <i>dos</b> tres</i></p>')).out, '<p><b>UNO <i>DOS</b> TRES</i></p>')
})
test('entidades: decodifica para el modelo y escapa al volver', async () => {
    const { out, sent } = await run('<p>fe&nbsp;&amp; raz&oacute;n &lt;x&gt; &alefsym;</p>')
    assert.equal(sent[0], 'fe & razón <x> &alefsym;')
    assert.equal(out, '<p>FE &amp; RAZÓN &lt;X&gt; &ALEFSYM;</p>')
})
test('la bibliografía queda en su idioma', async () => {
    const { out } = await run('<p>texto</p><h2>Bibliografía</h2><p>Stott, <em>La cruz de Cristo</em></p><h2>Otra parte</h2><p>sigue</p>')
    assert.equal(out, '<p>TEXTO</p><h2>BIBLIOGRAFÍA</h2><p>Stott, <em>La cruz de Cristo</em></p><h2>OTRA PARTE</h2><p>SIGUE</p>')
})
test('texto plano con párrafos separados por líneas en blanco', async () => {
    assert.equal((await run('uno dos\n\ntres')).out, 'UNO DOS\n\nTRES')
})
