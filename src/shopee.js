// Busca ofertas pela API oficial de afiliados da Shopee (o link já vem com a sua comissão).
// Credenciais: https://affiliate.shopee.com.br -> Open API -> AppID e Secret.
import crypto from 'node:crypto'

const ENDPOINT = 'https://open-api.affiliate.shopee.com.br/graphql'

// "System Error" (10000) é instabilidade/limite da Shopee: espera e tenta de novo, sem desistir da loja.
async function consultar(cfg, query, tentativa = 1) {
  try {
    return await consultarUmaVez(cfg, query)
  } catch (e) {
    if (tentativa < 3 && /error \[10000\]|System Error|fetch failed|timeout/i.test(e.message)) {
      await new Promise((r) => setTimeout(r, 4000 * tentativa))
      return consultar(cfg, query, tentativa + 1)
    }
    throw e
  }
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
