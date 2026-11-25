// Testa sem conectar no WhatsApp.
//   npm run testar-busca                       -> prévia do post do próximo horário
//   npm run testar-busca -- shopee muda        -> força loja e/ou tipo
//   npm run testar-busca -- agenda             -> mostra a agenda de hoje e de amanhã
//   npm run testar-busca -- lista mercadolivre "muda de orquidea"  -> lista produtos e motivo de recusa
import { carregarConfig } from './config.js'
import { carregarEstado } from './estado.js'
import { escolherProduto, motivoRecusa, ehMuda } from './seletor.js'
import { montarMensagem } from './mensagem.js'
import { buscarShopee } from './shopee.js'
import { buscarMercadoLivre } from './mercadolivre.js'
import { agora, planoDoHorario, proximos, NOME_PLATAFORMA } from './agenda.js'

const cfg = carregarConfig()
carregarEstado()
const args = process.argv.slice(2)

if (args[0] === 'agenda') {
  const { data } = agora(cfg)
  const amanha = new Date(Date.parse(`${data}T12:00:00Z`) + 864e5).toISOString().slice(0, 10)
  for (const d of [data, amanha]) {
    const planos = cfg.horarios.map((h) => ({ h, ...planoDoHorario(cfg, h, d) }))
    console.log(`\n📅 ${d}: ${planos.length} posts, ${planos.filter((p) => p.tipo === 'muda').length} mudas`)
    for (const p of planos) console.log(`  ${p.h}  ${(NOME_PLATAFORMA[p.plataforma] || 'qualquer').padEnd(13)} ${p.tipo === 'muda' ? '🌱 muda' : '🧰 outro'}`)
  }
} else if (args[0] === 'lista') {
  const [, plataforma, palavra] = args
  const lista = plataforma === 'shopee' ? await buscarShopee(cfg, palavra) : await buscarMercadoLivre(cfg, palavra)
  const tipo = /muda|orquidea|rosa do deserto/.test(palavra) ? 'muda' : 'outro'
  console.log(`${lista.length} produtos em ${plataforma} para "${palavra}" (tipo ${tipo}):\n`)
  for (const p of lista.slice(0, 25)) {
    const recusa = motivoRecusa(p, cfg, tipo)
    console.log(`${recusa ? '✗' : '✓'} R$ ${p.preco.toFixed(2).padStart(7)} | ${p.comissao ?? '?'}% | ${String(p.vendidos).padStart(5)} vend. | ${ehMuda(p.titulo) ? '🌱' : '  '} ${p.titulo.slice(0, 55)}${recusa ? '  ← ' + recusa : ''}`)
  }
} else {
  const prox = proximos(cfg, 1)[0]
  let plataforma = prox.plataforma, tipo = prox.tipo
  if (args.some((a) => ['ml', 'mercadolivre'].includes(a))) plataforma = 'mercadolivre'
  if (args.includes('shopee')) plataforma = 'shopee'
  if (args.includes('muda')) tipo = 'muda'
  if (args.includes('outro')) tipo = 'outro'
  console.log(`Simulando ${prox.rotulo}: ${NOME_PLATAFORMA[plataforma] || 'qualquer'} / ${tipo}`)
  const { produto } = await escolherProduto(cfg, { plataforma, tipo })
  console.log('\n----------- PRÉVIA DO POST -----------')
  console.log('[foto] ' + produto.imagem + '\n')
  console.log(montarMensagem(produto, cfg))
  console.log('--------------------------------------')
}
