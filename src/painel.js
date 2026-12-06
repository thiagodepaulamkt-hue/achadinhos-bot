// Painel no navegador do celular: http://localhost:8080
// Só abre no próprio aparelho (127.0.0.1), ninguém de fora acessa.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { RAIZ, lerConfigBruta, salvarConfigBruta } from './config.js'

const PORTA = Number(process.env.PORTA_PAINEL) || 8080
const HTML = path.join(RAIZ, 'src', 'painel.html')

function lerCorpo(req) {
  return new Promise((ok, erro) => {
    let dados = ''
    req.on('data', (c) => { dados += c; if (dados.length > 2e6) req.destroy() })
    req.on('end', () => { try { ok(dados ? JSON.parse(dados) : {}) } catch (e) { erro(e) } })
    req.on('error', erro)
  })
}

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(obj))
}

const BAIXAR = 'git fetch origin main || (sleep 5 && git fetch origin main) || (sleep 15 && git fetch origin main)'
const SEM_INTERNET = /could not (connect|resolve)|failed to connect|timed out|network is unreachable|temporary failure in name resolution/i

function explicarFalha(api, e) {
  const detalhe = String(e.stderr || e.stdout || e.message).trim().split('\n').slice(-4).join(' | ')
  api.log('❌ Falha ao atualizar: ' + detalhe)
  if (SEM_INTERNET.test(detalhe)) {
    return 'O Termux está sem internet agora (não alcançou o GitHub). Nada foi alterado. Se estiver no 4G: Configurações → Apps → Termux → Dados móveis → libere "Dados em segundo plano" e "Uso irrestrito de dados". Depois tente de novo.'
  }
  return 'Falha ao atualizar: ' + detalhe
}

function atualizarRobo(api) {
  api.log('⬇️  Atualizando o robô...')
  // Iguala o código ao do GitHub (o npm do celular reescreve o package-lock e travava o "git pull").
  // config.json e dados/ não são controlados pelo git, então ficam intactos.
  let saida
  try {
    // a internet do celular oscila (ex.: troca Wi-Fi/4G): tenta baixar 3 vezes antes de desistir
    saida = execSync(`(${BAIXAR}) && git reset --hard origin/main && npm install --no-audit --no-fund`, { cwd: RAIZ, encoding: 'utf8', timeout: 5 * 60 * 1000, stdio: 'pipe' })
  } catch (e) {
    throw new Error(explicarFalha(api, e))
  }
  api.log(saida.trim().split('\n').slice(-3).join(' | '))
  api.log('🔄 Reiniciando com a versão nova...')
  setTimeout(() => process.exit(0), 1500) // o iniciar.sh liga de novo
}

export function iniciarPainel(api) {
  const servidor = http.createServer(async (req, res) => {
    try {
      // proteção simples contra sites externos chamando a API pelo navegador
      if (req.method === 'POST' && req.headers.origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.origin)) {
        return json(res, 403, { erro: 'origem não permitida' })
      }
      const url = new URL(req.url, 'http://localhost')

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        return res.end(fs.readFileSync(HTML))
      }
      if (req.method === 'GET' && url.pathname === '/api/resumo') return json(res, 200, api.resumo())
      if (req.method === 'GET' && url.pathname === '/api/config') return json(res, 200, lerConfigBruta())

      if (req.method === 'POST' && url.pathname === '/api/config') {
        const nova = await lerCorpo(req)
        salvarConfigBruta(nova)
        await api.salvouConfig()
        return json(res, 200, { ok: true })
      }

      if (req.method === 'POST' && url.pathname === '/api/acao') {
        const { acao, plataforma, tipo } = await lerCorpo(req)
        const forcar = { plataforma: plataforma || undefined, tipo: tipo || undefined }
        switch (acao) {
          case 'pausar': api.pausar(true); return json(res, 200, { ok: true })
          case 'voltar': api.pausar(false); return json(res, 200, { ok: true })
          case 'previa': return json(res, 200, await api.gerarPrevia(forcar))
          case 'testar': await api.testar(forcar); return json(res, 200, { ok: true, msg: 'Post de teste enviado pro seu WhatsApp pessoal.' })
          case 'agora': await api.postarAgora(forcar); return json(res, 200, { ok: true, msg: 'Postado nos grupos!' })
          case 'novoCodigo': api.novoCodigo(); return json(res, 200, { ok: true, msg: 'Gerando código novo... aguarde uns segundos.' })
          case 'reconectar': api.reconectar(); return json(res, 200, { ok: true, msg: 'Reconectando...' })
          case 'grupos': return json(res, 200, { grupos: await api.listarGrupos() })
          case 'atualizar': atualizarRobo(api); return json(res, 200, { ok: true, msg: 'Atualizado! O robô vai reiniciar. Recarregue a página em 20 segundos.' })
          default: return json(res, 400, { erro: 'ação desconhecida' })
        }
      }
      json(res, 404, { erro: 'não encontrado' })
    } catch (e) {
      json(res, 400, { erro: e.message })
    }
  })
  servidor.on('error', (e) => api.log(e.code === 'EADDRINUSE' ? `⚠️  Painel: a porta ${PORTA} já está em uso (o robô já está aberto em outra sessão do Termux?)` : 'Painel: ' + e.message))
  servidor.listen(PORTA, '127.0.0.1', () => api.log(`🖥️  Painel aberto em http://localhost:${PORTA}`))
}
