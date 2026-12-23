// Resumo em Markdown (para o terminal e o resumo do GitHub Actions) e JSON completo do k6.
const ROTULOS = {
  abrir_kanban: 'Abrir o Kanban (`GET /task?organizationId`)',
  listar_organizacoes: 'Listar organizações (`GET /organization/me`)',
  ver_historico: 'Histórico da tarefa (`GET /task/{id}/history`)',
  mover_tarefa: 'Mover tarefa (`PATCH /task/{id}/status`)',
  criar_tarefa: 'Criar tarefa (`POST /task`)',
};

function segundos(duracao) {
  const m = String(duracao).match(/^(\d+)(s|m)$/);
  return m ? Number(m[1]) * (m[2] === 'm' ? 60 : 1) : 0;
}
const ms = (v) => (v === undefined ? '-' : `${Math.round(v)} ms`);

export function gerarResumo(dados, perfil, operacoes, definicoes) {
  const m = dados.metrics;
  const linhas = operacoes.map((op) => {
    const v = (m[`tempo_${op}`] || {}).values || {};
    return `| ${ROTULOS[op]} | ${definicoes[op].tipo} | ${v.count || 0} | ${ms(v.med)} | ${ms(v['p(90)'])} | ${ms(v['p(95)'])} | ${ms(v['p(99)'])} | ${ms(v.max)} |`;
  });
  const total = operacoes.reduce((soma, op) => soma + (((m[`tempo_${op}`] || {}).values || {}).count || 0), 0);
  const duracaoCarga = segundos(perfil.rampa) + segundos(perfil.estavel) + segundos(perfil.descida);

  const metas = [];
  for (const [nome, metrica] of Object.entries(m)) {
    for (const [expressao, resultado] of Object.entries(metrica.thresholds || {})) {
      const v = metrica.values || {};
      const medido = nome.startsWith('http_req_duration') ? ms(v['p(95)'])
        : nome.startsWith('http_req_failed') ? `${(100 * (v.rate || 0)).toFixed(2)}%`
          : nome.startsWith('checks') ? `${(100 * (v.rate || 0)).toFixed(2)}%`
            : String(v.count ?? '-');
      metas.push(`| \`${nome}\` | \`${expressao}\` | ${medido} | ${resultado.ok ? 'cumprida' : '**NÃO cumprida**'} |`);
    }
  }
  // Sem requisições medidas (por exemplo, falha na preparação), as metas do k6 passariam vazias
  const semDados = total === 0;
  const todasCumpridas = !semDados && metas.every((l) => !l.includes('NÃO'));

  const markdown = [
    `## Teste de desempenho da API (k6): ${semDados ? 'SEM DADOS (a execução falhou antes da carga)' : todasCumpridas ? 'metas cumpridas' : 'METAS NÃO CUMPRIDAS'}`,
    '',
    `- **Data:** ${new Date().toISOString()}`,
    `- **Commit:** ${__ENV.COMMIT || 'não informado'}${__ENV.TAG ? ` (tag ${__ENV.TAG})` : ''}`,
    `- **Ambiente:** ${__ENV.AMBIENTE || 'não informado'}`,
    `- **Perfil:** ${perfil.perfil}, com ${perfil.usuarios} usuários simultâneos (${perfil.organizacoes} organizações × ${perfil.membrosPorOrganizacao} membros), ${perfil.tarefasIniciais} tarefas iniciais por organização, ${perfil.rampa} de rampa + ${perfil.estavel} estáveis + ${perfil.descida} de descida`,
    `- **Requisições na fase de carga:** ${total} (média de ${(total / duracaoCarga).toFixed(1)} req/s)`,
    '',
    '| Operação | Tipo | Requisições | p50 | p90 | p95 | p99 | máx. |',
    '|---|---|---|---|---|---|---|---|',
    ...linhas,
    '',
    '| Métrica | Meta | Medido | Situação |',
    '|---|---|---|---|',
    ...metas,
    '',
  ].join('\n');
  return { markdown, json: JSON.stringify(dados, null, 2) };
}
