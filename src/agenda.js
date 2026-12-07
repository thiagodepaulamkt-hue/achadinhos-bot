// Qual loja e qual tipo (muda / outro) em cada horário.
const DIAS = { Sun: 'dom', Mon: 'seg', Tue: 'ter', Wed: 'qua', Thu: 'qui', Fri: 'sex', Sat: 'sab' }
const DIA_MS = 24 * 60 * 60 * 1000

export function agora(cfg) {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: cfg.fusoHorario, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).map((p) => [p.type, p.value]),
  )
  return { data: `${partes.year}-${partes.month}-${partes.day}`, hora: `${partes.hour}:${partes.minute}`, dia: DIAS[partes.weekday] }
}

/**
 * Lojas: alternam na ordem escolhida (1º horário ML, 2º Shopee, 3º ML...).
 * Mudas: intercaladas (muda, outro, muda...). A cada dia a muda troca de loja, então as duas
 * postam mudas, e metade ou mais dos posts do dia é muda.
 */
export function planoDoHorario(cfg, hora, data) {
  const i = cfg.horarios.indexOf(hora)
  const ordem = cfg.agenda.ordemPlataformas
  const plataforma = i >= 0 ? ordem[i % ordem.length] : null
  if (i < 0) return { plataforma, tipo: null }
  const numDia = Math.floor(Date.parse(`${data}T12:00:00Z`) / DIA_MS)

  // Modo "mercadolivre": nos horários do ML, X% são mudas; na Shopee, N mudas por dia (padrão 4); o resto outros.
  // O horário do "outro" no ML muda a cada dia, pra não cair sempre na mesma hora.
  // Sem o ML na agenda (ex.: "Só Shopee"), esse modo deixaria o dia sem mudas: aí as mudas intercalam na Shopee.
  if (cfg.mudas?.modo === 'mercadolivre' && ordem.includes('mercadolivre')) {
    // Mesma conta nas duas lojas: espalha as mudas pelo dia e gira o horário a cada dia.
    // Com a fração p, uma janela de N horários seguidos tem sempre round(N*p) mudas (ex.: Shopee 4 de 13).
    const daLoja = cfg.horarios.filter((_, k) => ordem[k % ordem.length] === plataforma).length
    const p = plataforma === 'mercadolivre'
      ? Math.min(1, Math.max(0, Number(cfg.mudas.proporcaoML ?? 0.75)))
      : Math.min(1, Math.max(0, Number(cfg.mudas.mudasShopeePorDia ?? 4) / (daLoja || 1)))
    const j = cfg.horarios.slice(0, i + 1).filter((_, k) => ordem[k % ordem.length] === plataforma).length - 1 + numDia
    return { plataforma, tipo: Math.ceil((j + 1) * p - 1e-9) > Math.ceil(j * p - 1e-9) ? 'muda' : 'outro' }
  }

  if (!cfg.mudas?.intercalar) return { plataforma, tipo: null }
  const invertido = cfg.mudas.inverterACadaDia && numDia % 2 === 1
  const total = cfg.horarios.length
  let muda = invertido ? i % 2 === 1 : i % 2 === 0
  // com número ímpar de horários, no dia invertido o último também é muda (garante >= 50%)
  if (invertido && total % 2 === 1 && i === total - 1) muda = true
  return { plataforma, tipo: muda ? 'muda' : 'outro' }
}

export function proximos(cfg, n = 4) {
  const { data, hora, dia } = agora(cfg)
  const lista = []
  for (let d = 0; d < 8 && lista.length < n; d++) {
    const dt = new Date(Date.parse(`${data}T12:00:00Z`) + d * DIA_MS)
    const dataD = dt.toISOString().slice(0, 10)
    const diaD = d === 0 ? dia : Object.values(DIAS)[dt.getUTCDay()]
    if (!cfg.diasDaSemana.includes(diaD)) continue
    for (const h of cfg.horarios) {
      if (d === 0 && h <= hora) continue
      lista.push({ data: dataD, hora: h, rotulo: d === 0 ? h : d === 1 ? `amanhã ${h}` : `${dataD.slice(8)}/${dataD.slice(5, 7)} ${h}`, ...planoDoHorario(cfg, h, dataD) })
      if (lista.length >= n) break
    }
  }
  return lista
}

export const NOME_PLATAFORMA = { mercadolivre: 'Mercado Livre', shopee: 'Shopee' }
