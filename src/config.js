import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ARQUIVO = path.join(RAIZ, 'config.json')
const EXEMPLO = path.join(RAIZ, 'config.example.json')
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/

const paraMin = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3))
const paraHora = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const soNumeros = (s) => String(s || '').replace(/\D/g, '')

/** Lê o config.json do jeito que está no arquivo (é o que o painel edita). */
export function lerConfigBruta() {
  if (!fs.existsSync(ARQUIVO)) fs.copyFileSync(EXEMPLO, ARQUIVO)
  return JSON.parse(fs.readFileSync(ARQUIVO, 'utf8').replace(/^﻿/, ''))
}

/** Valida e completa a config. Lança erro com mensagem amigável se algo estiver errado. */
export function normalizar(bruta) {
  const cfg = structuredClone(bruta)
  const a = (cfg.agenda ||= {})
  a.inicio ||= '08:00'
  a.fim ||= '21:00'
  if (!HORA.test(a.inicio)) throw new Error(`Horário de início inválido: "${a.inicio}" (use HH:MM)`)
  if (!HORA.test(a.fim)) throw new Error(`Horário de fim inválido: "${a.fim}" (use HH:MM)`)
  if (paraMin(a.fim) < paraMin(a.inicio)) throw new Error('O horário de fim precisa ser depois do início')
  a.intervaloMinutos = Number(a.intervaloMinutos) || 60
  if (a.intervaloMinutos < 10) throw new Error('Intervalo mínimo entre posts: 10 minutos')
  a.ordemPlataformas ||= ['mercadolivre', 'shopee']
  a.ordemPlataformas = a.ordemPlataformas.filter((p) => ['mercadolivre', 'shopee'].includes(p))
  if (!a.ordemPlataformas.length) throw new Error('Escolha pelo menos uma loja')
  a.seFalharUsarOutraPlataforma ??= true

  cfg.horarios = []
  for (let m = paraMin(a.inicio); m <= paraMin(a.fim); m += a.intervaloMinutos) cfg.horarios.push(paraHora(m))
  cfg.plataformas = [...new Set(a.ordemPlataformas)]

  cfg.numeroWhatsApp = soNumeros(cfg.numeroWhatsApp)
  cfg.administradores = (cfg.administradores || []).map(soNumeros).filter(Boolean)
  cfg.grupos = (cfg.grupos || []).map((g) => String(g).trim()).filter(Boolean)
  cfg.fusoHorario ||= 'America/Sao_Paulo'
  cfg.diasDaSemana ||= ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab']
  cfg.variacaoMinutos = Number(cfg.variacaoMinutos ?? 1)
  cfg.intervaloEntreGruposSegundos ||= [20, 45]
  cfg.comissaoMinima = Number(cfg.comissaoMinima ?? 8)
  cfg.precoMinimo = Number(cfg.precoMinimo) || 0
  cfg.precoMaximo = Number(cfg.precoMaximo) || 0
  cfg.naoRepetirPorDias = Number(cfg.naoRepetirPorDias ?? 15)
  cfg.similaridadeTituloMesmoDia = Number(cfg.similaridadeTituloMesmoDia ?? 0.7)
  // Proibidas que sempre valem (mesmo em config antigo do celular), somadas às do painel.
  const PROIBIDAS_PADRAO = ['artificial', 'brinquedo', 'infantil', 'fidget', 'squishy', 'confeitaria', 'bolo']
  cfg.palavrasProibidas = [...new Set([...(cfg.palavrasProibidas || []), ...PROIBIDAS_PADRAO])]
  cfg.mudas ||= {}
  cfg.mudas.intercalar ??= true
  cfg.mudas.inverterACadaDia ??= true
  cfg.mudas.modo ||= 'mercadolivre' // 'mercadolivre' = ML com X% de mudas e Shopee com N por dia | 'intercalar' = nas duas lojas
  cfg.mudas.proporcaoML = Number(cfg.mudas.proporcaoML ?? 0.75)
  // quantas mudas nos horários da Shopee (campo novo 'mudasShopee': padrão 7 de 13 = uma sim, uma não)
  cfg.mudas.mudasShopeePorDia = Number(cfg.mudas.mudasShopee ?? 7)
  cfg.palavrasChave ||= {}
  cfg.palavrasChave.mudas ||= []
  cfg.palavrasChave.outros ||= []
  cfg.mensagem ||= {}
  cfg.mensagem.cabecalho ??= '🔥 ACHADO DO DIA'
  cfg.mensagem.assinatura ??= ''
  cfg.shopee ||= {}
  cfg.shopee.comissaoMinimaMudas ??= 3 // mudas de verdade na Shopee pagam ~3%
  cfg.mercadolivre ||= {}
  cfg.mercadolivre.comissaoPorCategoria ||= {}
  return cfg
}

export function salvarConfigBruta(bruta) {
  normalizar(bruta) // lança erro se inválida, sem gravar nada
  const tmp = ARQUIVO + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(bruta, null, 2))
  fs.renameSync(tmp, ARQUIVO)
}

/** Objeto único e vivo: o painel salva e todo o robô passa a usar a config nova sem reiniciar. */
export const cfg = {}

export function recarregarConfig() {
  const nova = normalizar(lerConfigBruta())
  for (const k of Object.keys(cfg)) delete cfg[k]
  Object.assign(cfg, nova)
  return cfg
}

/** Usado na inicialização: em erro, explica e sai. */
export function carregarConfig() {
  try {
    return recarregarConfig()
  } catch (e) {
    console.error('❌ Erro no config.json: ' + e.message)
    process.exit(1)
  }
}
