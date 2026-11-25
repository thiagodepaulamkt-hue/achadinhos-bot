// Guarda o que já foi postado (pra não repetir), pausa e últimas palavras usadas.
import fs from 'node:fs'
import path from 'node:path'
import { RAIZ } from './config.js'

const PASTA = path.join(RAIZ, 'dados')
const ARQUIVO = path.join(PASTA, 'estado.json')
const DIA = 24 * 60 * 60 * 1000

let estado = { postados: {}, pausado: false, historico: [], ultimasPalavras: [] }

export function carregarEstado() {
  fs.mkdirSync(PASTA, { recursive: true })
  if (fs.existsSync(ARQUIVO)) {
    try {
      estado = { ...estado, ...JSON.parse(fs.readFileSync(ARQUIVO, 'utf8')) }
    } catch {
      console.warn('⚠️  dados/estado.json corrompido, começando do zero.')
    }
  }
  return estado
}

export function salvarEstado() {
  const tmp = ARQUIVO + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(estado, null, 2))
  fs.renameSync(tmp, ARQUIVO)
}

export const getEstado = () => estado

export function diaHoje(fuso) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

// ---------------------------------------------------------------- produto repetido
const IGNORAR = new Set(`de da do das dos para pra com sem e em no na nos nas o a os as um uma p c x
  envio imediato pronta pronto entrega frete gratis promocao oferta original novo nova qualidade premium
  top lindo linda super mega barato casa jardim planta plantas`.split(/\s+/))

export function tokensTitulo(titulo) {
  return [...new Set(
    titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ').split(' ')
      .map((t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t)) // mudas -> muda
      .filter((t) => t && !IGNORAR.has(t)),
  )]
}

function similaridade(a, b) {
  const A = new Set(a), B = new Set(b)
  if (!A.size || !B.size) return 0
  let comum = 0
  for (const t of A) if (B.has(t)) comum++
  return comum / (A.size + B.size - comum)
}

/** Retorna o motivo se o produto já saiu (mesmo ID/foto/família, ou título quase igual hoje). */
export function motivoRepetido(p, cfg) {
  for (const chave of p.chaves) {
    const quando = estado.postados[chave]
    if (quando && Date.now() - quando < cfg.naoRepetirPorDias * DIA) return 'já postado (mesmo produto)'
  }
  const hoje = diaHoje(cfg.fusoHorario)
  const tokens = tokensTitulo(p.titulo)
  for (const h of estado.historico) {
    if (h.dia !== hoje) break
    if (similaridade(tokens, h.tokens || []) >= cfg.similaridadeTituloMesmoDia) return 'produto igual já postado hoje (link diferente)'
  }
  return null
}

export function marcarPostado(produto, cfg, palavra) {
  for (const chave of produto.chaves) estado.postados[chave] = Date.now()
  estado.historico.unshift({
    quando: new Date().toISOString(),
    dia: diaHoje(cfg.fusoHorario),
    plataforma: produto.plataforma,
    tipo: produto.tipo,
    titulo: produto.titulo,
    preco: produto.preco,
    tokens: tokensTitulo(produto.titulo),
  })
  estado.historico = estado.historico.slice(0, 300)
  if (palavra) estado.ultimasPalavras = [palavra, ...estado.ultimasPalavras.filter((x) => x !== palavra)].slice(0, 12)
  for (const [k, t] of Object.entries(estado.postados)) if (Date.now() - t > 90 * DIA) delete estado.postados[k]
  salvarEstado()
}
