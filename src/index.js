import path from 'node:path'
import fs from 'node:fs'
import pino from 'pino'
import { Jimp } from 'jimp'
import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers, fetchLatestBaileysVersion } from '@whiskeysockets/baileys'
import { cfg, carregarConfig, recarregarConfig, RAIZ } from './config.js'
import { carregarEstado, getEstado, salvarEstado, marcarPostado, diaHoje } from './estado.js'
import { agora, planoDoHorario, proximos, NOME_PLATAFORMA } from './agenda.js'
import { escolherProduto } from './seletor.js'
import { montarMensagem } from './mensagem.js'
import { limparCacheML } from './mercadolivre.js'
import { iniciarPainel } from './painel.js'

carregarConfig()
carregarEstado()

// ---------------------------------------------------------------- log (também aparece no painel)
const LOGS = []
export function log(...a) {
  const linha = `${new Date().toLocaleTimeString('pt-BR', { timeZone: cfg.fusoHorario })} ${a.join(' ')}`
  console.log(linha)
  LOGS.push(linha)
  if (LOGS.length > 300) LOGS.shift()
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
const aleatorio = (min, max) => min + Math.random() * (max - min)
const numeroDe = (jid = '') => jid.split('@')[0].split(':')[0]
const sem9 = (n) => n.replace(/^(55\d\d)9(\d{8})$/, '$1$2') // celular BR com e sem o 9º dígito

let sock = null
let geracao = 0
let conectado = false
let codigoPareamento = null
let gruposAlvo = [] // [{ id, nome }]
let postando = false
const sessaoDir = path.join(RAIZ, 'dados', 'sessao')

// ---------------------------------------------------------------- WhatsApp
// Versão do WhatsApp Web que o robô diz usar. Se ficar velha, o WhatsApp recusa a conexão (erro 405).
// A Baileys mudou de pasta no GitHub e a função dela (fetchLatestBaileysVersion) passou a cair na versão
// antiga embutida; por isso lemos o arquivo no lugar novo e, se falhar, usamos a reserva abaixo.
const VERSAO_RESERVA = [2, 3000, 1056491763] // atualizada em 05/12/2026
const FONTES_VERSAO = [
  'https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/packages/baileys/src/Defaults/baileys-version.json',
  'https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/baileys-version.json',
]
let versaoLogada = ''

async function versaoWhatsApp() {
  let versao = null
  for (const url of FONTES_VERSAO) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) })
      const v = r.ok ? (await r.json()).version : null
      if (Array.isArray(v) && v.length === 3 && v.every(Number.isInteger)) { versao = v; break }
    } catch { /* tenta a próxima */ }
  }
  if (!versao) {
    try {
      const { version, isLatest } = await fetchLatestBaileysVersion()
      if (isLatest) versao = version
    } catch { /* usa a reserva */ }
  }
  // nunca usa uma versão mais velha que a reserva
  if (!versao || versao[2] < VERSAO_RESERVA[2]) versao = VERSAO_RESERVA
  const texto = versao.join('.')
  if (texto !== versaoLogada) { versaoLogada = texto; log(`ℹ️  Versão do WhatsApp Web: ${texto}`) }
  return versao
}

async function iniciar() {
  const minha = ++geracao
  conectado = false
  const { state, saveCreds } = await useMultiFileAuthState(sessaoDir)
  const version = await versaoWhatsApp()

  const s = makeWASocket({
    auth: state,
    version,
    logger: pino({ level: 'silent' }),
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  })
  sock = s
  s.ev.on('creds.update', saveCreds)
  let codigoPedido = false

  s.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (minha !== geracao) return
    if (qr && !state.creds.registered && !codigoPedido) {
      codigoPedido = true
      if (!cfg.numeroWhatsApp) {
        codigoPareamento = null
        return log('📲 Falta o número do chip dos achadinhos. Preencha no painel → Contas.')
      }
      try {
        const c = await s.requestPairingCode(cfg.numeroWhatsApp)
        codigoPareamento = c.match(/.{1,4}/g).join('-')
        log(`📲 CÓDIGO DE PAREAMENTO: ${codigoPareamento} (digite no WhatsApp do chip → Dispositivos conectados → Conectar com número de telefone)`)
      } catch (e) {
        log('Falha ao pedir código de pareamento:', e.message)
      }
    }
    if (connection === 'open') {
      conectado = true
      codigoPareamento = null
      log(`✅ Conectado ao WhatsApp como ${numeroDe(s.user?.id)}`)
      await resolverGrupos().catch((e) => log('Erro ao ler grupos:', e.message))
    }
    if (connection === 'close') {
      conectado = false
      const codigo = lastDisconnect?.error?.output?.statusCode
      if (codigo === DisconnectReason.loggedOut) {
        log('❌ O WhatsApp do chip desconectou o robô. Gere um novo código no painel.')
        fs.rmSync(sessaoDir, { recursive: true, force: true })
      } else {
        log(`🔌 Conexão caiu (${codigo ?? 'sem código'}). Reconectando...`)
      }
      setTimeout(() => { if (minha === geracao) iniciar() }, codigo === DisconnectReason.loggedOut ? 2000 : 5000)
    }
  })

  s.ev.on('messages.upsert', async ({ messages }) => {
    if (minha !== geracao) return
    for (const m of messages) {
      try { await tratarComando(m) } catch (e) { log('Erro no comando:', e.message) }
    }
  })
}

function reconectar({ apagarSessao = false } = {}) {
  geracao++ // invalida o socket atual
  try { sock?.end?.(undefined) } catch { /* já fechado */ }
  if (apagarSessao) fs.rmSync(sessaoDir, { recursive: true, force: true })
  codigoPareamento = null
  conectado = false
  setTimeout(iniciar, 1000)
}

async function resolverGrupos() {
  const todos = Object.values(await sock.groupFetchAllParticipating())
  gruposAlvo = []
  for (const alvo of cfg.grupos) {
    const t = alvo.toLowerCase()
    const g = todos.find((x) => x.id === alvo) || todos.find((x) => x.subject?.trim().toLowerCase() === t) || todos.find((x) => x.subject?.toLowerCase().includes(t))
    if (g) gruposAlvo.push({ id: g.id, nome: g.subject })
    else log(`⚠️  Grupo "${alvo}" não encontrado no WhatsApp do chip.`)
  }
  log(`👥 Grupos de destino: ${gruposAlvo.map((g) => g.nome).join(' | ') || 'NENHUM'}`)
  return todos
}

// JID real do seu número pessoal (resolve a questão do 9º dígito)
const jidCache = {}
async function jidDoNumero(n) {
  if (jidCache[n]) return jidCache[n]
  for (const tentativa of [n, sem9(n), n.replace(/^(55\d\d)(\d{8})$/, '$19$2')]) {
    try {
      const [r] = await sock.onWhatsApp(tentativa)
      if (r?.exists) return (jidCache[n] = r.jid)
    } catch { /* tenta o próximo */ }
  }
  return `${n}@s.whatsapp.net`
}

// Avisos pro seu WhatsApp pessoal (no máximo 1 do mesmo tipo a cada 3h)
const ultimoAviso = {}
async function avisar(tipo, texto) {
  log(texto)
  if (!conectado || !cfg.administradores.length) return
  if (ultimoAviso[tipo] && Date.now() - ultimoAviso[tipo] < 3 * 3600 * 1000) return
  ultimoAviso[tipo] = Date.now()
  for (const n of cfg.administradores) await sock.sendMessage(await jidDoNumero(n), { text: `🤖 ${texto}` }).catch(() => {})
}

// Baixa a foto uma vez e gera a miniatura aqui (o Baileys não reconhece o jimp 1.x sozinho).
async function prepararFoto(url) {
  if (!url) return null
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(20000) })
    if (!resp.ok) throw new Error('foto respondeu ' + resp.status)
    const imagem = Buffer.from(await resp.arrayBuffer())
    let jpegThumbnail
    try {
      const img = await Jimp.read(imagem)
      jpegThumbnail = await img.resize({ w: 32 }).getBuffer('image/jpeg', { quality: 50 })
    } catch { /* sem miniatura, a foto vai mesmo assim */ }
    return { imagem, jpegThumbnail }
  } catch (e) {
    log(`   (sem foto: ${e.message})`)
    return null
  }
}

async function enviar(jid, foto, texto) {
  if (foto) {
    try {
      await sock.sendMessage(jid, { image: foto.imagem, caption: texto, ...(foto.jpegThumbnail && { jpegThumbnail: foto.jpegThumbnail }) })
      return
    } catch (e) {
      log(`   (falhou com foto, mandando só texto: ${e.message})`)
    }
  }
  await sock.sendMessage(jid, { text: texto })
}

// ---------------------------------------------------------------- Postagem
function planoAgora(forcar = {}) {
  const prox = proximos(cfg, 1)[0] || {}
  return { plataforma: forcar.plataforma || prox.plataforma || null, tipo: forcar.tipo || prox.tipo || null, rotulo: prox.rotulo ? `(como ${prox.rotulo})` : '' }
}

/** Gera o post sem enviar (prévia do painel). */
async function gerarPrevia(forcar = {}) {
  const plano = planoAgora(forcar)
  const { produto } = await escolherProduto(cfg, { ...plano, log, avisar })
  return { produto, texto: montarMensagem(produto, cfg) }
}

/** destino: 'grupos' | 'admin' | jid */
async function postar({ destino = 'grupos', plataforma = null, tipo = null, rotulo = '' } = {}) {
  if (postando) throw new Error('Já tem uma postagem em andamento, aguarde.')
  if (!conectado) throw new Error('O robô não está conectado ao WhatsApp.')
  postando = true
  try {
    const teste = destino !== 'grupos'
    log(`${teste ? '🧪 Teste' : '🚀 Postando'} ${rotulo} → ${plataforma ? NOME_PLATAFORMA[plataforma] : 'qualquer loja'} / ${tipo || 'qualquer tipo'}`)
    const { produto, palavra } = await escolherProduto(cfg, { plataforma, tipo, log, avisar })
    const texto = montarMensagem(produto, cfg)
    log(`   ✔ ${NOME_PLATAFORMA[produto.plataforma]} | ${produto.tipo} | ${produto.comissao ?? "?"}% | R$ ${produto.preco} | ${produto.titulo.slice(0, 60)}`)

    let destinos = gruposAlvo
    if (destino === 'admin') {
      if (!cfg.administradores.length) throw new Error('Cadastre seu número pessoal no painel → Contas.')
      destinos = [{ id: await jidDoNumero(cfg.administradores[0]), nome: 'seu número pessoal' }]
    } else if (teste) destinos = [{ id: destino, nome: 'você' }]
    if (!destinos.length) throw new Error('Nenhum grupo de destino encontrado no WhatsApp do chip.')

    const foto = await prepararFoto(produto.imagem)
    for (let i = 0; i < destinos.length; i++) {
      if (i > 0) await esperar(aleatorio(...cfg.intervaloEntreGruposSegundos) * 1000)
      await enviar(destinos[i].id, foto, texto)
      log(`   📤 enviado para ${destinos[i].nome}`)
    }
    if (!teste) marcarPostado(produto, cfg, palavra)
    return { produto, texto }
  } finally {
    postando = false
  }
}

// ---------------------------------------------------------------- Agenda
const disparados = new Set()
setInterval(async () => {
  const { data, hora, dia } = agora(cfg)
  if (!cfg.horarios.includes(hora) || !cfg.diasDaSemana.includes(dia)) return
  const chave = `${data} ${hora}`
  if (disparados.has(chave)) return
  disparados.add(chave)
  if (disparados.size > 100) disparados.delete(disparados.values().next().value)
  if (getEstado().pausado) return log(`⏸️  ${hora}: pausado, não postei.`)
  const plano = planoDoHorario(cfg, hora, data)
  await esperar(aleatorio(0, cfg.variacaoMinutos) * 60 * 1000)
  try {
    await postar({ ...plano, rotulo: hora })
  } catch (e) {
    log('❌ Falha na postagem:', e.message)
    avisar('falha-post', `Não consegui postar às ${hora}: ${e.message}`)
  }
}, 15 * 1000)

// ---------------------------------------------------------------- Comandos pelo WhatsApp
const AJUDA = `🤖 *Comandos do robô*
!teste – post de teste só aqui
!teste ml | shopee | muda | outro – força loja/tipo
!agora – posta agora nos grupos
!pausar / !voltar – pausa ou retoma
!status – situação e próximos horários
O resto se ajusta no painel do app.`

function podeComandar(m) {
  const chat = m.key.remoteJid || ''
  if (chat.endsWith('@g.us') || chat === 'status@broadcast') return false
  const numerosDoChat = [chat, m.key.remoteJidAlt, m.key.senderPn].filter(Boolean).map(numeroDe)
  if (m.key.fromMe) {
    const meus = [sock.user?.id, sock.user?.lid].filter(Boolean).map(numeroDe)
    return numerosDoChat.some((n) => meus.includes(n))
  }
  const admins = new Set(cfg.administradores.map(sem9))
  return numerosDoChat.some((n) => admins.has(sem9(n)))
}

async function tratarComando(m) {
  if (!m.message || !podeComandar(m)) return
  if (Date.now() / 1000 - Number(m.messageTimestamp || 0) > 120) return
  const texto = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim().toLowerCase()
  if (!texto.startsWith('!')) return
  const chat = m.key.remoteJid
  const responder = (t) => sock.sendMessage(chat, { text: t })
  const estado = getEstado()
  const [cmd, ...args] = texto.split(/\s+/)
  const forcar = {}
  if (args.some((a) => ['ml', 'mercadolivre', 'meli'].includes(a))) forcar.plataforma = 'mercadolivre'
  if (args.includes('shopee')) forcar.plataforma = 'shopee'
  if (args.some((a) => ['muda', 'mudas'].includes(a))) forcar.tipo = 'muda'
  if (args.some((a) => ['outro', 'outros'].includes(a))) forcar.tipo = 'outro'
  const tentar = async (fn) => { try { await fn() } catch (e) { await responder('❌ ' + e.message) } }

  switch (cmd) {
    case '!teste': await responder('🧪 Gerando post de teste...'); return tentar(() => postar({ ...planoAgora(forcar), destino: chat }))
    case '!agora': await responder('🚀 Postando nos grupos...'); return tentar(() => postar(planoAgora(forcar)))
    case '!pausar': estado.pausado = true; salvarEstado(); return responder('⏸️ Postagens pausadas. Mande !voltar para retomar.')
    case '!voltar': estado.pausado = false; salvarEstado(); return responder('▶️ Postagens automáticas retomadas.')
    case '!status': {
      const s = resumo()
      return responder(`📊 *Status*\n${s.pausado ? '⏸️ PAUSADO' : '▶️ Ativo'}\nGrupos: ${s.grupos.length}\nHoje: ${s.hoje.posts} posts (${s.hoje.mudas} mudas)\n\n*Próximos:*\n${s.proximos.map((p) => `• ${p.rotulo} ${NOME_PLATAFORMA[p.plataforma]} – ${p.tipo}`).join('\n')}`)
    }
    default: return responder(AJUDA)
  }
}

// ---------------------------------------------------------------- API usada pelo painel
function resumo() {
  const estado = getEstado()
  const hoje = estado.historico.filter((h) => h.dia === diaHoje(cfg.fusoHorario))
  return {
    conectado,
    pareado: fs.existsSync(path.join(sessaoDir, 'creds.json')) && conectado,
    codigoPareamento,
    numeroChip: cfg.numeroWhatsApp,
    pausado: estado.pausado,
    grupos: gruposAlvo,
    gruposConfigurados: cfg.grupos,
    horarios: cfg.horarios,
    proximos: proximos(cfg, 5),
    hoje: { posts: hoje.length, mudas: hoje.filter((h) => h.tipo === 'muda').length },
    historico: estado.historico.slice(0, 15).map(({ tokens, ...h }) => h),
    alertas: alertasConfig(),
    logs: LOGS.slice(-120),
  }
}

function alertasConfig() {
  const a = []
  if (!cfg.numeroWhatsApp) a.push('Falta o número do chip dos achadinhos (Contas).')
  if (!cfg.administradores.length) a.push('Falta seu número pessoal (Contas), para testes e avisos.')
  if (cfg.plataformas.includes('shopee') && (!cfg.shopee.appId || !cfg.shopee.secret)) a.push('Shopee desligada: falta AppID e Secret da Open API (Contas).')
  if (cfg.plataformas.includes('mercadolivre') && !cfg.mercadolivre.linkAfiliadoExemplo) a.push('Mercado Livre desligado: falta um link de afiliado meli.la da sua conta (Contas). Sem ele o robô não sabe para qual conta vai a comissão.')
  if (cfg.plataformas.includes('mercadolivre') && !cfg.mercadolivre.cookieSessao) a.push('Links do ML vão sair longos: cole o cookie de sessão do ML para gerar meli.la (Contas).')
  return a
}

const api = {
  resumo,
  log,
  async salvouConfig() {
    const numeroAntes = cfg.numeroWhatsApp
    recarregarConfig()
    limparCacheML()
    log('💾 Configurações salvas e aplicadas.')
    if (conectado) await resolverGrupos().catch(() => {})
    else if (cfg.numeroWhatsApp && cfg.numeroWhatsApp !== numeroAntes) reconectar({ apagarSessao: true })
  },
  pausar(v) { getEstado().pausado = v; salvarEstado(); log(v ? '⏸️ Pausado pelo painel.' : '▶️ Retomado pelo painel.') },
  testar: (forcar) => postar({ ...planoAgora(forcar), destino: 'admin' }),
  postarAgora: (forcar) => postar(planoAgora(forcar)),
  gerarPrevia,
  novoCodigo: () => reconectar({ apagarSessao: true }),
  reconectar: () => reconectar(),
  async listarGrupos() {
    if (!conectado) throw new Error('Conecte o WhatsApp primeiro.')
    return (await resolverGrupos()).map((g) => g.subject).sort()
  },
}

// ----------------------------------------------------------------
log(`🌱 Robô PomarApp iniciando. ${cfg.horarios.length} posts por dia, de ${cfg.horarios[0]} a ${cfg.horarios.at(-1)}.`)
iniciarPainel(api)
iniciar()
process.on('unhandledRejection', (e) => log('Erro inesperado:', e?.message || e))
