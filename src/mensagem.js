// Formato:
// 🔥 ACHADO DO DIA
//
// 📦 Título
//
// De ~R$ 48,55~
// 💰 Por *R$ 36,90* (-24%)
//
// 🏪 Shopee
// 🛒 link
//
// 📢 PomarApp (Ofertas)

const brl = (v) => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const LOJAS = { shopee: 'Shopee', mercadolivre: 'Mercado Livre' }

export function montarMensagem(p, cfg) {
  const titulo = p.titulo.length > 120 ? p.titulo.slice(0, 117).trimEnd() + '...' : p.titulo
  const linhas = []
  if (cfg.mensagem.cabecalho) linhas.push(cfg.mensagem.cabecalho, '')
  linhas.push(`📦 ${titulo}`, '')
  const desconto = p.precoAntigo ? Math.round((1 - p.preco / p.precoAntigo) * 100) : 0
  if (p.precoAntigo && desconto >= 1) {
    linhas.push(`De ~${brl(p.precoAntigo)}~`)
    linhas.push(`💰 Por *${brl(p.preco)}* (-${desconto}%)`)
  } else {
    linhas.push(`💰 Por *${brl(p.preco)}*`)
  }
  linhas.push('', `🏪 ${LOJAS[p.plataforma]}`, `🛒 ${p.link}`)
  if (cfg.mensagem.assinatura) linhas.push('', cfg.mensagem.assinatura)
  return linhas.join('\n')
}
