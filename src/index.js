import path from 'node:path'
import fs from 'node:fs'
import pino from 'pino'
import { Jimp } from 'jimp'
import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers, fetchLatestBaileysVersion, prepareWAMessageMedia, generateWAMessageFromContent } from '@whiskeysockets/baileys'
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
// Nada pode ficar esperando para sempre (a internet do celular às vezes "congela" uma chamada).
const comPrazo = (promessa, ms, oque) => Promise.race([promessa, new Promise((_, erro) => setTimeout(() => erro(new Error(`${oque} travou (mais de ${Math.round(ms / 1000)}s)`)), ms))])
const numeroDe = (jid = '') => jid.split('@')[0].split(':')[0]
const sem9 = (n) => n.replace(/^(55\d\d)9(\d{8})$/, '$1$2') // celular BR com e sem o 9º dígito

let sock = null
let geracao = 0
let conectado = false
let codigoPareamento = null
let gruposAlvo = [] // [{ id, nome }]
let postando = 0 // hora em que a postagem atual começou (0 = nenhuma)
const sessaoDir = path.join(RAIZ, 'dados', 'sessao')

// ---------------------------------------------------------------- WhatsApp
// Versão do WhatsApp Web que o robô diz usar. Se ficar velha, o WhatsApp recusa a conexão (erro 405).
// A Baileys mudou de pasta no GitHub e a função dela (fetchLatestBaileysVersion) passou a cair na versão
// antiga embutida; por isso lemos o arquivo no lugar novo e, se falhar, usamos a reserva abaixo.
const VERSAO_RESERVA = [2, 3000, 1058448691] // atualizada em 11/12/2026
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
        const msg = String(e?.message || e)
        log('Falha ao pedir código de pareamento:', msg)
        if (/rate|overlimit|429/i.test(msg)) log('   ⏳ O WhatsApp limitou os pedidos de código (muitos seguidos). Espere 1 hora sem tocar em "Gerar código novo" e tente uma vez só.')
        else if (/bad.?request|400/i.test(msg)) log('   ☎️ O WhatsApp recusou o número. Confira em Contas o número do chip, com DDD (ex.: 37 99999-9999).')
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
      const [r] = await comPrazo(sock.onWhatsApp(tentativa), 20000, "a consulta do número")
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
  for (const n of cfg.administradores) await comPrazo(jidDoNumero(n).then((jid) => sock.sendMessage(jid, { text: `🤖 ${texto}` })), 60000, 'o aviso').catch(() => {})
}

// No 4G a conexão do WhatsApp cai e volta sozinha (408). Em vez de desistir, espera ela voltar.
async function esperarConexao(maxMs = 3 * 60 * 1000) {
  const ate = Date.now() + maxMs
  while (!conectado && Date.now() < ate) await esperar(2000)
  return conectado
}

const ehJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
const ehPng = (b) => b.length > 8 && b.subarray(1, 4).toString() === 'PNG'

// Baixa a foto (3 tentativas, a internet do celular oscila), garante JPEG/PNG (o WhatsApp não aceita
// GIF/WebP como foto de post: converte) e gera a miniatura (o Baileys não reconhece o jimp 1.x sozinho).
async function prepararFoto(url) {
  if (!url) { log('   (produto sem foto na loja)'); return null }
  let ultimoErro
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36' } })
      if (!resp.ok) throw new Error('a loja respondeu ' + resp.status)
      let imagem = Buffer.from(await resp.arrayBuffer())
      if (imagem.length < 1000) throw new Error('arquivo de foto vazio')
      let img = null
      try { img = await Jimp.read(imagem) } catch { /* formato que o jimp não lê */ }
      if (!ehJpeg(imagem) && !ehPng(imagem)) {
        if (!img) throw new Error('formato de foto não suportado')
        imagem = await img.getBuffer('image/jpeg', { quality: 85 })
      }
      let jpegThumbnail
      try { if (img) jpegThumbnail = await img.clone().resize({ w: 32 }).getBuffer('image/jpeg', { quality: 50 }) } catch { /* vai sem miniatura */ }
      return { imagem, jpegThumbnail }
    } catch (e) {
      ultimoErro = e
      if (tentativa < 3) await esperar(3000 * tentativa)
    }
  }
  log(`   (sem foto depois de 3 tentativas: ${ultimoErro.message})`)
  return null
}

// Sobe a foto para o WhatsApp UMA vez só. Depois a mesma foto (já no servidor) vai para todos os
// grupos: assim nunca acontece de um grupo receber com foto e outro sem.
async function subirFoto(foto, texto) {
  let ultimoErro
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    if (!(await esperarConexao())) { ultimoErro = new Error('WhatsApp desconectado'); continue }
    try {
      const { imageMessage } = await comPrazo(prepareWAMessageMedia(
        { image: foto.imagem, caption: texto, ...(foto.jpegThumbnail && { jpegThumbnail: foto.jpegThumbnail }) },
        { upload: sock.waUploadToServer, logger: pino({ level: 'silent' }), mediaUploadTimeoutMs: 60000 },
      ), 120000, 'subir a foto')
      return imageMessage
    } catch (e) {
      ultimoErro = e
      log(`   (subir a foto falhou, tentativa ${tentativa}/4: ${e.message})`)
      await esperar(8000 * tentativa)
    }
  }
  log(`   (não consegui subir a foto: ${ultimoErro?.message}). O post vai SEM foto em todos os grupos.`)
  return null
}

/** midia: imageMessage já enviado ao servidor (ou null = só texto). Mesma mensagem em todos os grupos. */
async function enviar(jid, midia, texto) {
  let ultimoErro
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    if (!(await esperarConexao())) { ultimoErro = new Error('WhatsApp desconectado'); continue }
    try {
      if (midia) {
        const msg = generateWAMessageFromContent(jid, { imageMessage: midia }, { userJid: sock.user.id })
        await comPrazo(sock.relayMessage(jid, msg.message, { messageId: msg.key.id }), 90000, 'o envio')
      } else {
        await comPrazo(sock.sendMessage(jid, { text: texto }), 90000, 'o envio')
      }
      return
    } catch (e) {
      ultimoErro = e
      log(`   (envio falhou, tentativa ${tentativa}/4: ${e.message})`)
      await esperar(8000 * tentativa)
    }
  }
  throw ultimoErro // nunca troca para "só texto" num grupo: o post fica igual em todos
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
  // Uma postagem não dura mais que uns 10 min; se a marca é mais velha que 20 min, ela travou: libera.
  if (postando && Date.now() - postando < 20 * 60 * 1000) throw new Error('Já tem uma postagem em andamento, aguarde.')
  if (postando) log('   (a postagem anterior tinha travado; liberando)')
  if (!conectado) log('   (WhatsApp reconectando, esperando até 3 minutos...)')
  if (!(await esperarConexao())) throw new Error('O robô não está conectado ao WhatsApp.')
  const minha = (postando = Date.now())
  try {
    const teste = destino !== 'grupos'
    log(`${teste ? '🧪 Teste' : '🚀 Postando'} ${rotulo} → ${plataforma ? NOME_PLATAFORMA[plataforma] : 'qualquer loja'} / ${tipo || 'qualquer tipo'}`)
    const { produto, palavra } = await comPrazo(escolherProduto(cfg, { plataforma, tipo, log, avisar }), 8 * 60 * 1000, 'a escolha do produto')
    const texto = montarMensagem(produto, cfg)
    log(`   ✔ ${NOME_PLATAFORMA[produto.plataforma]} | ${produto.tipo} | ${produto.comissao ?? "?"}% | R$ ${produto.preco} | ${produto.titulo.slice(0, 60)}`)

    let destinos = gruposAlvo
    if (destino === 'admin') {
      if (!cfg.administradores.length) throw new Error('Cadastre seu número pessoal no painel → Contas.')
      destinos = [{ id: await jidDoNumero(cfg.administradores[0]), nome: 'seu número pessoal' }]
    } else if (teste) destinos = [{ id: destino, nome: 'você' }]
    if (!destinos.length) throw new Error('Nenhum grupo de destino encontrado no WhatsApp do chip.')

    const foto = await prepararFoto(produto.imagem)
    const midia = foto ? await subirFoto(foto, texto) : null
    let enviados = 0
    for (let i = 0; i < destinos.length; i++) {
      if (i > 0) await esperar(aleatorio(...cfg.intervaloEntreGruposSegundos) * 1000)
      try {
        await enviar(destinos[i].id, midia, texto)
        enviados++
        log(`   📤 enviado para ${destinos[i].nome}`)
      } catch (e) {
        log(`   ❌ não foi para ${destinos[i].nome}: ${e.message}`) // segue para os outros grupos
      }
    }
    if (!enviados) throw new Error('não consegui enviar para nenhum grupo (conexão instável)')
    if (!teste) marcarPostado(produto, cfg, palavra)
    return { produto, texto }
  } finally {
    if (postando === minha) postando = 0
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
  // Se falhar (Shopee instável, WhatsApp caiu), tenta de novo mais 2 vezes antes de desistir do horário.
  // Só repete quando nada foi enviado, então não duplica post nos grupos.
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    try {
      await postar({ ...plano, rotulo: tentativa > 1 ? `${hora} (tentativa ${tentativa})` : hora })
      return
    } catch (e) {
      log(`❌ Falha na postagem (${tentativa}/3):`, e.message)
      if (tentativa === 3) return avisar('falha-post', `Não consegui postar às ${hora}: ${e.message}`)
      await esperar(tentativa * 2 * 60 * 1000) // 2 min, depois 4 min
    }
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
