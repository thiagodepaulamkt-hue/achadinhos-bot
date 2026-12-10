// Escolhe o produto do horário: plataforma (ML / Shopee) + tipo (muda / outro), com todos os filtros.
import { buscarShopee, linkCurtoShopee } from './shopee.js'
import { buscarMercadoLivre, linkCurtoML } from './mercadolivre.js'
import { getEstado, motivoRepetido } from './estado.js'

const sortear = (lista) => lista[Math.floor(Math.random() * lista.length)]
const normalizar = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// É muda/planta viva? (e não vaso, adubo, semente etc. que aparecem nas buscas de muda)
const SINAL_MUDA = /\b(mudas?|enxertad[ao]s?|orquideas?|rosas? do deserto|bonsai|suculentas?|cactos?|cactus|plantas? (vivas?|naturais?|adultas?)|bulbos?|rizomas?|clonad[ao]s?|alporquia|ja produz|produzindo|producao rapida|prontas? para (o )?plantio)\b/
const NAO_MUDA = /\b(vasos?|cachepots?|substratos?|adubos?|fertilizantes?|suportes?|sementes?|artificia(l|is)|enfeites?|quadros?|adesivos?|tesouras?|regador(es)?|livros?|vitaminas?|estampas?|capas?|luminarias?|bandejas?|tubetes?|sacos?|sacolas?|plasticos?|embalage(m|ns)|etiquetas?|placas?|kit ferramentas?|bebedouros?|irrigadores?|gotejadores?|pratos?|ancinhos?|enxadas?|telas?|sombrites?|estufas?)\b/
export const ehMuda = (titulo) => {
  const t0 = normalizar(titulo)
  // "Muda de jabuticaba + adubo natural": o brinde depois do "+" não transforma a muda em adubo
  const t = SINAL_MUDA.test(t0.split('+')[0]) ? t0.replace(/\+\s*(adubo|substrato|fertilizante|vaso|brinde)s?\b.*$/, '') : t0
  return SINAL_MUDA.test(t) && !NAO_MUDA.test(t) && !/sement|\bseeds?\b|\bsem\. /.test(t) && // pega "sement." abreviado
    !/\bmuda(m)? (de )?cor|\bmuda(m)? de (temperatura|tom|forma)|\b(squishy|fidget|toys?|sensorial|anti.?stress|caneca|copo|garrafa|camiseta|esmalte|batom|pelucia|led|lampada)\b/.test(t) && // "muda" do verbo mudar
    !/\b(fibras?|musgos?|esfagno|sphagnum|frisador(es)?|eva|gel|hidrogel|hidrosilo|arranhador(es)?|gatos?|cachorros?|pets?|formato|moldes?|forminhas?|artesanato|coco|cascas?|pedras?|cascalhos?|argila|carvao|xaxim|casca de pinus|perlita|vermiculita|enraizador|hormonio|clips?|presilhas?|grampos?|amarrilhos?|arames?|cordas?|pulverizador(es)?|kit cultivo|npk|calcario|(micro)?nutrientes?|nutric(ao|oes)|osmocote|bokashi|farinha de osso|torta de mamona|inseticidas?|fungicidas?|defensivos?|neem|cupinicida|formicida|crescimento e floracao|miniaturas?|maquetes?|ameixas?|frutas? secas?|tint|labial|batom|capotraste|violao|guitarra|cavadeiras?|pacotes? (para|p) mudas?|saquinhos?|stencil|cortador(es)?|floral|simulad[ao]s?|buques?|noiva|remedios?|penas|passaros?|ferramentas?|transplante|decorac(ao|oes)|decorativ[ao]s?|chaveiros?|bijuterias?|brincos?|colares?|pingentes?|tecidos?|toalhas?|almofadas?|papel|quadros?|pinturas?|imas?)\b/.test(t) // acessórios que citam a planta
}

// O título precisa ter pelo menos uma palavra importante da busca (evita "brinquedo" na busca "regador").
const raiz = (w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)
export function temAVerComBusca(titulo, palavra) {
  const t = normalizar(titulo)
  const chaves = normalizar(palavra).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !['para', 'muda', 'mudas', 'plantas', 'planta', 'jardim', 'kit'].includes(w)).map(raiz)
  return !chaves.length || chaves.some((w) => t.includes(w))
}
export function motivoRecusa(p, cfg, tipo, palavra) {
  // ML não informa comissão por produto: sem a % da categoria, passa direto. Shopee informa e é checada.
  // Mudas de verdade na Shopee pagam ~3%: elas têm um mínimo próprio (usado quando o ML está barrado).
  const minimo = tipo === 'muda' && p.plataforma === 'shopee' && cfg.shopee.comissaoMinimaMudas != null ? Number(cfg.shopee.comissaoMinimaMudas) : cfg.comissaoMinima
  if (p.comissao == null) { if (p.plataforma !== 'mercadolivre') return 'comissão não informada' }
  else if (p.comissao < minimo) return `comissão ${p.comissao}% < ${minimo}%`
  if (cfg.precoMinimo && p.preco < cfg.precoMinimo) return 'preço abaixo do mínimo'
  if (cfg.precoMaximo && p.preco > cfg.precoMaximo) return 'preço acima do máximo'
  const t = normalizar(p.titulo)
  const proibida = cfg.palavrasProibidas.find((w) => t.includes(normalizar(w)))
  if (proibida) return `palavra proibida "${proibida}"`
  if (tipo === 'muda' && !ehMuda(p.titulo)) return 'não é muda'
  if (tipo === 'outro' && ehMuda(p.titulo)) return 'é muda (horário de outros produtos)'
  if (palavra && !temAVerComBusca(p.titulo, palavra)) return 'não tem a ver com a busca'
  const regras = cfg[p.plataforma] || {}
  if (regras.vendasMinimas && p.vendidos < regras.vendasMinimas) return 'poucas vendas'
  if (regras.notaMinima && p.nota != null && p.nota < regras.notaMinima) return 'nota baixa'
  if (!p.link) return 'sem link'
  return motivoRepetido(p, cfg)
}

// Mais vendidos, melhor comissão e desconto sobem; sorteia entre os melhores pra variar.
function pontuar(p) {
  return Math.log10(p.vendidos + 10) * 2 + p.comissao / 4 + (p.desconto || 0) / 10 + (p.nota || 4) - (p.anuncio ? 0.5 : 0)
}

async function buscar(plataforma, cfg, palavra) {
  if (plataforma === 'shopee') return buscarShopee(cfg, palavra, Math.random() < 0.6 ? 2 : 5)
  if (plataforma === 'mercadolivre') return buscarMercadoLivre(cfg, palavra)
  throw new Error('plataforma desconhecida: ' + plataforma)
}

// Mudas que mais vendem no ML (pesquisa de 06/12/2026: vendas dos 10 primeiros de cada busca).
// Peso maior = sai mais vezes. Somam-se às palavras de mudas do painel (que ficam com peso 1).
export const MUDAS_MAIS_VENDIDAS = {
  'orquidea negra': 5, 'orquidea denphal': 5, 'orquidea phalaenopsis': 5, 'muda de jabuticaba': 5, 'muda de amora': 4,
  'orquidea dendrobium': 4, 'orquidea cattleya': 4, 'muda de acerola': 4,
  'rosa do deserto': 3, 'rosa do deserto enxertada': 3, 'orquidea oncidium': 3, 'orquidea vanda': 2,
  'muda de mirtilo': 2, 'muda de uva': 2, 'muda frutifera enxertada': 2, 'muda limao siciliano': 2, 'muda de morango': 2,
  'muda de lichia': 2, 'muda de abacate': 2, 'muda de manga': 2, 'muda de figo': 2,
  'philodendron': 2, 'hoya': 2, 'anturio': 2, 'jiboia planta': 2, 'espada de sao jorge': 2,
  'suculentas naturais': 2, 'echeveria': 2, 'cacto natural': 2, 'bonsai': 2, 'orquidea adulta': 2,
  'muda orquidea': 4, 'muda planta': 3, 'muda frutifera': 3, 'orquidea cymbidium': 2, 'orquidea thyrsiflorum': 2,
  'muda de goiaba': 2, 'muda de agapanto': 2, 'muda de pequi': 1, 'muda de podocarpo': 1, 'muda de erica': 1,
  'muda chuva de prata': 1, 'muda limao taiti': 2, 'muda jabuticaba olho de boi': 2, 'muda de pitanga': 1, 'muda de maracuja': 1,
  'muda de bougainville': 2, 'rosa trepadeira': 2, 'muda de azaleia': 2, 'muda de jasmim': 2, 'muda de lavanda': 2, 'muda de hortensia': 2,
}

// Ordem das palavras: sorteio com peso (as mais vendidas saem antes com mais frequência);
// as usadas há pouco ficam por último, para variar.
function ordemDasPalavras(cfg, tipo) {
  const base = cfg.palavrasChave[tipo === 'muda' ? 'mudas' : 'outros']
  const pesos = new Map(base.map((w) => [w, 1]))
  if (tipo === 'muda' && cfg.mudas?.preferirMaisVendidas !== false) {
    for (const [w, peso] of Object.entries(MUDAS_MAIS_VENDIDAS)) pesos.set(w, Math.max(peso, pesos.get(w) || 0))
  }
  const recentes = new Set(getEstado().ultimasPalavras)
  const sorteio = [...pesos].map(([w, peso]) => [w, Math.random() ** (1 / peso) - (recentes.has(w) ? 1 : 0)])
  return sorteio.sort((a, b) => b[1] - a[1]).map(([w]) => w)
}

const ERRO_FATAL = /config\.json|matt_word|error \[100(2\d|3\d)\]|pediu verificação|pediu captcha|em pausa|\(429\)/ // credencial faltando ou bloqueio: não insiste na plataforma

async function tentar(cfg, plataforma, tipo, log, avisar, maxPalavras = plataforma === 'mercadolivre' ? 3 : 6) {
  const ordem = ordemDasPalavras(cfg, tipo)
  if (!ordem.length) return null
  for (const palavra of ordem.slice(0, maxPalavras)) {
    let produtos
    try {
      produtos = await buscar(plataforma, cfg, palavra)
    } catch (e) {
      log(`   ⚠️  ${e.message}`)
      if (ERRO_FATAL.test(e.message)) {
        if (/pediu verificação|pediu captcha/.test(e.message)) avisar?.("ml-bloqueado", "⚠️ O Mercado Livre bloqueou a busca de produtos (" + e.message + "). Enquanto isso, os horários do ML usam a Shopee. Cole um cookie novo no painel → Contas (pegue com o ML aberto e logado no Chrome).")
        return { erro: e.message }
      }
      continue
    }
    const aprovados = produtos.filter((x) => !motivoRecusa(x, cfg, tipo, palavra))
    log(`   🔎 ${plataforma} [${tipo}] "${palavra}": ${produtos.length} achados, ${aprovados.length} aprovados`)
    if (!aprovados.length) continue
    aprovados.sort((a, b) => pontuar(b) - pontuar(a))
    const produto = sortear(aprovados.slice(0, 8))
    produto.tipo = tipo
    if (produto.plataforma === 'shopee') {
      try { produto.link = await linkCurtoShopee(cfg, produto) } catch (e) { log(`   (link curto Shopee falhou: ${e.message})`) }
    }
    if (produto.plataforma === 'mercadolivre' && cfg.mercadolivre.cookieSessao) {
      try {
        produto.link = await linkCurtoML(cfg, produto.urlProduto)
      } catch (e) {
        log(`   (link curto ML falhou, usando link longo com sua etiqueta: ${e.message})`)
        avisar?.('cookie-ml', `⚠️ Link curto do Mercado Livre falhou: ${e.message}. Os posts do ML seguem saindo com o link longo, que também comissiona. Cole um cookie novo no painel → Contas.`)
      }
    }
    return { produto, palavra }
  }
  return null
}

/**
 * plataforma: a do horário (ou null = qualquer). tipo: 'muda' | 'outro' | null.
 * Ordem de tentativa: plataforma+tipo → outra plataforma+tipo (se permitido) → plataforma+outro tipo.
 */
export async function escolherProduto(cfg, { plataforma = null, tipo = null, log = console.log, avisar = null } = {}) {
  const todas = cfg.plataformas
  const principal = plataforma || sortear(todas)
  const tipos = tipo ? [tipo, tipo === 'muda' ? 'outro' : 'muda'] : ['muda', 'outro']
  const outras = todas.filter((p) => p !== principal)
  const permitirOutra = !plataforma || cfg.agenda.seFalharUsarOutraPlataforma

  const tentativas = [[principal, tipos[0]]]
  // Muda na Shopee é rara: sem muda boa lá, o horário fica com outro produto da Shopee (mantém a alternância das lojas).
  const shopeeMuda = principal === 'shopee' && tipos[0] === 'muda'
  if (shopeeMuda) tentativas.push([principal, tipos[1]])
  if (permitirOutra) for (const o of outras) tentativas.push([o, tipos[0]])
  if (!shopeeMuda) tentativas.push([principal, tipos[1]])
  if (permitirOutra) for (const o of outras) tentativas.push([o, tipos[1]])

  const erros = []
  const fatais = new Set()
  for (const [plat, tp] of tentativas) {
    if (fatais.has(plat)) continue
    const r = await tentar(cfg, plat, tp, log, avisar)
    if (r?.erro) { fatais.add(plat); erros.push(r.erro); continue }
    if (r) return r
  }
  throw new Error('Nenhum produto passou nos filtros.' + (erros.length ? ' Erros: ' + [...new Set(erros)].join(' | ') : ''))
}
