// Busca ofertas pela API oficial de afiliados da Shopee (o link já vem com a sua comissão).
// Credenciais: https://affiliate.shopee.com.br -> Open API -> AppID e Secret.
import crypto from 'node:crypto'

const ENDPOINT = 'https://open-api.affiliate.shopee.com.br/graphql'

// "System Error" (10000) é instabilidade da própria Shopee (testado em 05/12/2026: ela recusava ~1 a cada 2
// chamadas, mesmo espaçadas e de internet fixa). Também cobre a internet do celular oscilando.
// Espera cada vez mais e tenta até 5 vezes, sem desistir da loja.
const ESPERAS = [3000, 8000, 15000, 25000]
const INSTAVEL = /error \[10000\]|System Error|fetch failed|timeout|aborted|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|Unexpected token|JSON/i
let ultimaChamada = 0

async function consultar(cfg, query) {
  let ultimoErro
  for (let tentativa = 0; tentativa <= ESPERAS.length; tentativa++) {
    // no mínimo 2s entre chamadas, para não piorar a instabilidade
    const falta = ultimaChamada + 2000 - Date.now()
    if (falta > 0) await new Promise((r) => setTimeout(r, falta))
    ultimaChamada = Date.now()
    try {
      return await consultarUmaVez(cfg, query)
    } catch (e) {
      ultimoErro = e
      if (!INSTAVEL.test(e.message) || tentativa === ESPERAS.length) break
      await new Promise((r) => setTimeout(r, ESPERAS[tentativa] + Math.random() * 2000))
    }
  }
  throw ultimoErro
}

async function consultarUmaVez(cfg, query) {
  const { appId, secret } = cfg.shopee
  if (!appId || !secret) throw new Error('Shopee sem appId/secret no config.json')
  const corpo = JSON.stringify({ query })
  const ts = Math.floor(Date.now() / 1000)
  const assinatura = crypto.createHash('sha256').update(`${appId}${ts}${corpo}${secret}`).digest('hex')
  const resp = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `SHA256 Credential=${appId}, Timestamp=${ts}, Signature=${assinatura}`,
    },
    body: corpo,
    signal: AbortSignal.timeout(20000),
  })
  const json = await resp.json()
  if (json.errors?.length) throw new Error('Shopee: ' + json.errors.map((e) => e.message).join('; '))
  return json.data
}

/** Garante link curto s.shopee.com.br com a sua comissão. */
export async function linkCurtoShopee(cfg, produto) {
  if (/s\.shopee\.com\.br/.test(produto.link)) return produto.link
  const data = await consultar(cfg, `mutation { generateShortLink(input: { originUrl: ${JSON.stringify(produto.linkOriginal || produto.link)}, subIds: ["pomarapp"] }) { shortLink } }`)
  return data?.generateShortLink?.shortLink || produto.link
}

/** sortType: 1 relevância, 2 mais vendidos, 5 maior comissão */
export async function buscarShopee(cfg, palavra, sortType = 2) {
  const query = `{
    productOfferV2(keyword: ${JSON.stringify(palavra)}, sortType: ${sortType}, page: 1, limit: 50) {
      nodes { itemId shopId productName commissionRate price priceMin priceMax priceDiscountRate imageUrl offerLink productLink ratingStar sales shopName }
    }
  }`
  const data = await consultar(cfg, query)
  const nodes = data?.productOfferV2?.nodes || []
  return nodes.map((n) => {
    const preco = Number(n.priceMin || n.price)
    const desconto = Number(n.priceDiscountRate) || 0
    const foto = (n.imageUrl || '').split('/').pop()
    return {
      plataforma: 'shopee',
      chaves: [`shopee:${n.itemId}`, foto && `img:${foto}`].filter(Boolean),
      titulo: n.productName,
      preco,
      precoAntigo: desconto > 0 && desconto < 95 ? Math.round((preco / (1 - desconto / 100)) * 100) / 100 : null,
      desconto,
      comissao: Math.round(Number(n.commissionRate) * 1000) / 10, // vem como 0.12 = 12%
      nota: Number(n.ratingStar) || null,
      vendidos: Number(n.sales) || 0,
      freteGratis: false,
      imagem: n.imageUrl,
      link: n.offerLink,
      linkOriginal: n.productLink,
      loja: n.shopName,
    }
  })
}
