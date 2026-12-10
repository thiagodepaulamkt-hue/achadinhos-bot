// Mercado Livre não tem API aberta de afiliados e bloqueou a busca da API pública (403).
// Por isso: lemos a página pública de busca (lista.mercadolivre.com.br) e montamos o link de
// afiliado com as suas etiquetas (matt_word / matt_tool), tiradas de um link que você gerou no painel.

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'

let etiquetasCache = null
let etiquetasDe = ''
export function limparCacheML() { etiquetasCache = null; csrfCache = null; bloqueadoSemLoginAte = 0; logadoPausadoAte = 0; guardadas.clear() }

// ---------------------------------------------------------------- link curto (meli.la)
// O "Gerador de links" do painel de afiliados funciona com a sessão do navegador (cookie).
// O cookie é colado no painel do robô. Se falhar, usa o link longo com a etiqueta (também comissiona).
const UA_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
let csrfCache = null

async function tokenCsrf(cookie, urlProduto) {
  if (csrfCache && Date.now() - csrfCache.quando < 30 * 60 * 1000) return csrfCache.token
  const resp = await fetch(urlProduto, { headers: { cookie, 'user-agent': UA_PC }, signal: AbortSignal.timeout(20000) })
  const html = await resp.text()
  const token = html.match(/csrfToken[^"]*"([^"]+)"/)?.[1] || html.match(/name="csrf-token"\s+content="([^"]+)"/)?.[1] || cookie.match(/(?:^|;\s*)_csrf=([^;]+)/)?.[1]
  if (!token) throw new Error('não achei o token de segurança (cookie expirado?)')
  csrfCache = { token, quando: Date.now() }
  return token
}

/** Gera meli.la. Lança erro se não der (cookie vencido, ML mudou etc.). */
export async function linkCurtoML(cfg, urlProduto) {
  const cookie = (cfg.mercadolivre.cookieSessao || '').trim().replace(/^cookie:\s*/i, '')
  if (!cookie) throw new Error('sem cookie de sessão do ML (link curto desligado)')
  const etiquetas = await etiquetasAfiliado(cfg)
  const tag = (cfg.mercadolivre.etiqueta || '').trim() || etiquetas.matt_word
  const limpa = urlProduto.split('#')[0].split('?')[0]
  const headers = {
    accept: 'application/json, text/plain, */*',
    'content-type': 'application/json',
    'x-csrf-token': await tokenCsrf(cookie, limpa),
    cookie,
    referer: limpa,
    origin: 'https://www.mercadolivre.com.br',
    'user-agent': UA_PC,
  }
  const resp = await fetch('https://www.mercadolivre.com.br/affiliate-program/api/v2/stripe/user/links', {
    method: 'POST', headers, body: JSON.stringify({ url: limpa, tag }), signal: AbortSignal.timeout(20000),
  })
  const texto = await resp.text()
  if (!resp.ok) {
    csrfCache = null
    throw new Error(`ML recusou o link curto (${resp.status})${resp.status === 401 || resp.status === 403 ? ': cookie expirado, cole um novo no painel' : ''}`)
  }
  const curto = JSON.parse(texto).short_url
  if (!curto) throw new Error('ML não devolveu o link curto')
  return curto
}

/** Lê matt_word/matt_tool do link de exemplo (aceita meli.la encurtado ou link longo). */
export async function etiquetasAfiliado(cfg) {
  const exemplo = (cfg.mercadolivre.linkAfiliadoExemplo || '').trim()
  if (etiquetasCache && etiquetasDe === exemplo) return etiquetasCache
  etiquetasDe = exemplo
  if (!exemplo) throw new Error('Mercado Livre sem "linkAfiliadoExemplo" no config.json')
  let url = exemplo
  if (!/matt_/.test(url)) {
    const resp = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) })
    url = resp.url
    if (!/matt_/.test(url)) {
      // alguns redirecionamentos param numa página com o destino dentro do HTML
      const html = await resp.text()
      const m = html.match(/https?:[^"'\s]*matt_[^"'\s]*/)
      if (m) url = m[0].replace(/\\u002F/g, '/').replace(/&amp;/g, '&')
    }
  }
  const params = new URL(url).searchParams
  const etiquetas = {}
  for (const [k, v] of params) if (k.startsWith('matt_')) etiquetas[k] = v
  if (!etiquetas.matt_word && !etiquetas.matt_tool) {
    throw new Error('Não achei matt_word/matt_tool no link de exemplo do ML. Gere um link no painel de afiliados e cole no config.')
  }
  etiquetasCache = etiquetas
  return etiquetas
}

export function linkAfiliadoML(urlProduto, etiquetas) {
  const u = new URL(urlProduto)
  u.hash = ''
  for (const [k, v] of Object.entries(etiquetas)) u.searchParams.set(k, v)
  return u.toString()
}

/** Extrai todos os objetos "polycard":{...} do HTML da busca. */
export function extrairPolycards(html) {
  let cards = lerPolycards(html)
  // Em algumas versões da página os dados vêm dentro de um texto, com as aspas escapadas (\")
  if (!cards.length && html.includes('\\"polycard\\":{')) cards = lerPolycards(html.replace(/\\(["\\/])/g, '$1'))
  return cards
}

function lerPolycards(html) {
  const marca = '"polycard":{'
  const cards = []
  let i = html.indexOf(marca)
  while (i !== -1) {
    const inicio = i + marca.length - 1
    let prof = 0, emString = false, escape = false, fim = -1
    for (let j = inicio; j < html.length; j++) {
      const c = html[j]
      if (emString) {
        if (escape) escape = false
        else if (c === '\\') escape = true
        else if (c === '"') emString = false
      } else if (c === '"') emString = true
      else if (c === '{') prof++
      else if (c === '}' && --prof === 0) { fim = j; break }
    }
    if (fim === -1) break
    try { cards.push(JSON.parse(html.slice(inicio, fim + 1))) } catch { /* ignora card quebrado */ }
    i = html.indexOf(marca, fim)
  }
  return cards
}

function comissaoDaCategoria(cfg, caminho) {
  const tabela = cfg.mercadolivre.comissaoPorCategoria
  // do mais específico pro mais geral
  for (const id of [...caminho].reverse()) {
    if (typeof tabela[id] === 'number') return tabela[id]
  }
  return null
}

export function cardParaProduto(card, cfg, etiquetas) {
  const md = card.metadata || {}
  if (!md.id || !md.url) return null
  const comp = Object.fromEntries((card.components || []).map((c) => [c.type, c]))
  const titulo = comp.title?.title?.text
  const preco = comp.price?.price?.current_price?.value ?? md.signal?.prc
  if (!titulo || !preco) return null

  let precoAntigo = null
  for (const l of comp.price?.price?.price_labels || []) {
    for (const v of l.values || []) if (v.price?.previous) precoAntigo = v.price.value
  }
  const notaTxt = comp.review_compacted?.review_compacted?.values?.find((v) => v.key === 'label')?.label?.text
  const caminho = (md.category_path || '').split(',').filter(Boolean)
  const foto = card.pictures?.pictures?.[0]?.id
  const urlProduto = 'https://' + md.url.replace(/^https?:\/\//, '')

  // várias "identidades" do mesmo produto: anúncio, produto do vendedor, família, catálogo e foto
  const catalogo = md.url.match(/\/p\/(MLB\d+)/)?.[1]
  const chaves = [`ml:${md.id}`, md.user_product_id && `ml:up:${md.user_product_id}`, md.pid_family && `ml:fam:${md.pid_family}`, catalogo && `ml:cat:${catalogo}`, foto && `img:${foto}`].filter(Boolean)

  return {
    plataforma: 'mercadolivre',
    chaves,
    titulo,
    preco: Number(preco),
    precoAntigo: precoAntigo && precoAntigo > preco ? Number(precoAntigo) : null,
    desconto: precoAntigo && precoAntigo > preco ? Math.round((1 - preco / precoAntigo) * 100) : 0,
    comissao: comissaoDaCategoria(cfg, caminho),
    categorias: caminho,
    nota: notaTxt ? Number(notaTxt) : null,
    vendidos: Number(md.tracks?.sold_quantity) || 0,
    freteGratis: Boolean(md.signal?.ship_fs),
    imagem: foto ? `https://http2.mlstatic.com/D_NQ_NP_2X_${foto}-F.jpg` : null,
    link: etiquetas ? linkAfiliadoML(urlProduto, etiquetas) : urlProduto,
    urlProduto,
    anuncio: md.is_pad === 'true',
  }
}

// Desde 07/12/2026 o ML pede login para visitas automáticas. Sem login bloqueado, a busca usa a sua sessão
// (o mesmo cookie do link curto), como se você abrisse a busca no navegador. Volume baixo: ~1 busca por horário.
let bloqueadoSemLoginAte = 0
const BLOQUEIO = /account-verification|negative_traffic|\/gz\/|login\.|captcha|risk-verification/
// Captcha com o seu cookie = o ML desconfiou da sua conta. Não insiste (protege a conta de afiliado): para 12h.
let logadoPausadoAte = 0

async function abrirBusca(url, cookie) {
  const headers = cookie
    ? { cookie, 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', accept: 'text/html,application/xhtml+xml', referer: 'https://www.mercadolivre.com.br/' }
    : { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' }
  return fetch(url, { headers, signal: AbortSignal.timeout(25000) })
}

// Calma com o ML: no máximo 1 busca a cada ~10-15s; se ele responder 429 ("muitos pedidos"), para 20 min.
// Cada busca boa fica guardada 3h (a mesma palavra no mesmo período não gera acesso novo).
let ultimaBusca = 0
let pausaAte = 0
const guardadas = new Map()

export async function buscarMercadoLivre(cfg, palavra) {
  const chave = palavra.trim().toLowerCase()
  const guardada = guardadas.get(chave)
  if (guardada && Date.now() - guardada.quando < 3 * 60 * 60 * 1000) return guardada.produtos
  if (Date.now() < pausaAte) throw new Error(`Mercado Livre em pausa por excesso de pedidos (volta às ${new Date(pausaAte).toTimeString().slice(0, 5)})`)
  const falta = ultimaBusca + 10000 + Math.random() * 5000 - Date.now()
  if (falta > 0) await new Promise((r) => setTimeout(r, falta))
  ultimaBusca = Date.now()
  try {
    const produtos = await buscarMercadoLivreAgora(cfg, palavra)
    guardadas.set(chave, { quando: Date.now(), produtos })
    if (guardadas.size > 60) guardadas.delete(guardadas.keys().next().value)
    return produtos
  } finally {
    ultimaBusca = Date.now()
  }
}

async function buscarMercadoLivreAgora(cfg, palavra) {
  const etiquetas = await etiquetasAfiliado(cfg)
  const slug = palavra.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-')
  const url = `https://lista.mercadolivre.com.br/${slug}`
  const cookie = (cfg.mercadolivre.cookieSessao || '').trim().replace(/^cookie:\s*/i, '')
  let resp, semLogin = false
  if (Date.now() >= bloqueadoSemLoginAte) {
    resp = await abrirBusca(url)
    semLogin = true
    if (BLOQUEIO.test(resp.url)) { bloqueadoSemLoginAte = Date.now() + 6 * 60 * 60 * 1000; resp = null; semLogin = false }
  }
  if (!resp) {
    if (Date.now() < logadoPausadoAte) throw new Error(`Mercado Livre pediu captcha na sua conta: busca do ML em pausa até ${new Date(logadoPausadoAte).toTimeString().slice(0, 5)} para proteger a conta`)
    if (!cookie) throw new Error('Mercado Livre pediu verificação (login) e não há cookie de sessão no painel: busca do ML pausada')
    resp = await abrirBusca(url, cookie)
    if (/captcha|risk-verification/.test(resp.url)) {
      logadoPausadoAte = Date.now() + 12 * 60 * 60 * 1000
      throw new Error('Mercado Livre pediu captcha na sua conta: busca do ML em pausa por 12h para proteger a conta')
    }
    if (BLOQUEIO.test(resp.url)) throw new Error('Mercado Livre pediu verificação mesmo com o seu cookie (cookie vencido?): busca do ML pausada')
  }
  if (resp.status === 429) {
    pausaAte = Date.now() + 20 * 60 * 1000
    throw new Error(`Mercado Livre pediu para ir devagar (429): busca do ML em pausa por 20 min`)
  }
  if (!resp.ok) throw new Error(`Mercado Livre respondeu ${resp.status} na busca "${palavra}"`)
  const html = await resp.text()
  const cards = extrairPolycards(html)
  if (!cards.length) {
    // Diz o que veio, para dar pra corrigir pelo print do Registro
    const titulo = (html.match(/<title[^>]*>([^<]*)/i)?.[1] || '').trim().slice(0, 60)
    const pista = `[${resp.status} ${new URL(resp.url).hostname}${new URL(resp.url).pathname.slice(0, 40)} | "${titulo}" | ${Math.round(html.length / 1024)}kb | pc:${html.split('polycard').length - 1} res:${html.split('"results"').length - 1} ${cookie && !semLogin ? 'logado' : 'sem login'}]`
    throw new Error(`Mercado Livre: nenhum produto lido na busca "${palavra}" ${pista}`)
  }
  return cards.map((c) => cardParaProduto(c, cfg, etiquetas)).filter(Boolean)
}
