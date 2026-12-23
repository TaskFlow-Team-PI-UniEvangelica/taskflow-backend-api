// Teste de desempenho da API do TaskFlow (k6). Cenário de referência do RNF-001:
// 10 organizações × 5 membros = 50 usuários simultâneos, 200 tarefas iniciais por organização,
// 30 s de rampa, 3 min estáveis e 15 s de descida. Execução: ver README ("Teste de desempenho").
import exec from 'k6/execution';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { API_URL, NOME_PERFIL, PERFIL, RESULTADOS_DIR, TOTAL_USUARIOS } from './suporte/ambiente.js';
import { renovar } from './suporte/keycloak.js';
import { STATUS, novaTarefa, prepararDados } from './suporte/preparacao.js';
import { gerarResumo } from './suporte/resumo.js';

const OPERACOES = {
  abrir_kanban: { peso: 40, tipo: 'leitura' },
  listar_organizacoes: { peso: 20, tipo: 'leitura' },
  ver_historico: { peso: 10, tipo: 'leitura' },
  mover_tarefa: { peso: 20, tipo: 'escrita' },
  criar_tarefa: { peso: 10, tipo: 'escrita' },
};
const tempos = Object.fromEntries(Object.keys(OPERACOES).map((op) => [op, new Trend(`tempo_${op}`, true)]));
const numeracaoDuplicada = new Counter('numeracao_duplicada');

export const options = {
  setupTimeout: '10m',
  teardownTimeout: '2m',
  scenarios: {
    carga: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: PERFIL.rampa, target: TOTAL_USUARIOS },
        { duration: PERFIL.estavel, target: TOTAL_USUARIOS },
        { duration: PERFIL.descida, target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  // Metas do RNF-001: se alguma não for cumprida, o k6 termina com erro
  thresholds: {
    'http_req_duration{tipo:leitura}': ['p(95)<500'],
    'http_req_duration{tipo:escrita}': ['p(95)<800'],
    'http_req_failed{fase:carga}': ['rate<0.01'],
    'checks{fase:carga}': ['rate>0.99'],
    numeracao_duplicada: ['count==0'],
  },
  summaryTrendStats: ['count', 'avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  return prepararDados();
}

// Estado de cada usuário virtual (cada VU representa um membro)
let sessao = null;
let tarefas = [];

function sortearOperacao() {
  let sorteio = Math.random() * 100;
  for (const [nome, op] of Object.entries(OPERACOES)) {
    sorteio -= op.peso;
    if (sorteio < 0) return nome;
  }
  return 'abrir_kanban';
}

function requisitar(operacao, metodo, caminho, corpo, esperado) {
  const { tipo } = OPERACOES[operacao];
  const r = http.request(metodo, `${API_URL}${caminho}`, corpo === undefined ? null : JSON.stringify(corpo), {
    headers: { Authorization: `Bearer ${sessao.accessToken}`, 'Content-Type': 'application/json' },
    tags: { fase: 'carga', tipo, operacao, name: `${metodo} ${caminho.replace(/\d+/g, '{id}')}` },
  });
  tempos[operacao].add(r.timings.duration);
  check(r, { [`${operacao}: HTTP ${esperado}`]: (res) => res.status === esperado }, { fase: 'carga', operacao });
  return r;
}

export default function (dados) {
  const usuario = dados.usuarios[(exec.vu.idInTest - 1) % dados.usuarios.length];
  if (!sessao) sessao = usuario.sessao;
  // O access token do realm dura 5 minutos: renova com folga
  if (Date.now() - sessao.obtidoEm > 200_000) sessao = renovar(sessao);

  const org = usuario.organizationId;
  const operacao = tarefas.length === 0 ? 'abrir_kanban' : sortearOperacao();

  if (operacao === 'abrir_kanban') {
    const r = requisitar(operacao, 'GET', `/task?organizationId=${org}`, undefined, 200);
    if (r.status === 200) tarefas = r.json().map((t) => ({ id: t.id, status: t.status }));
  } else if (operacao === 'listar_organizacoes') {
    requisitar(operacao, 'GET', '/organization/me', undefined, 200);
  } else if (operacao === 'ver_historico') {
    const tarefa = tarefas[Math.floor(Math.random() * tarefas.length)];
    requisitar(operacao, 'GET', `/task/${tarefa.id}/history`, undefined, 200);
  } else if (operacao === 'mover_tarefa') {
    const tarefa = tarefas[Math.floor(Math.random() * tarefas.length)];
    const outros = STATUS.filter((s) => s !== tarefa.status);
    const novo = outros[Math.floor(Math.random() * outros.length)];
    const r = requisitar(operacao, 'PATCH', `/task/${tarefa.id}/status`, { status: novo }, 204);
    if (r.status === 204) tarefa.status = novo;
  } else {
    const r = requisitar(operacao, 'POST', '/task', novaTarefa(exec.scenario.iterationInTest, org, usuario.id), 201);
    if (r.status === 201) tarefas.push({ id: r.json('id'), status: r.json('status') });
  }

  sleep(1 + Math.random() * 2); // pausa de uma pessoa entre ações
}

/** Integridade: com criações simultâneas, a numeração das tarefas não pode se repetir na organização. */
export function teardown(dados) {
  numeracaoDuplicada.add(0);
  for (const org of dados.organizacoes) {
    const dono = renovar(dados.usuarios[org.dono].sessao);
    const r = http.get(`${API_URL}/task?organizationId=${org.id}`, {
      headers: { Authorization: `Bearer ${dono.accessToken}` }, tags: { fase: 'verificacao' },
    });
    const numeros = r.json().map((t) => t.taskNumber);
    numeracaoDuplicada.add(numeros.length - new Set(numeros).size);
  }
}

export function handleSummary(dados) {
  const { markdown, json } = gerarResumo(dados, { perfil: NOME_PERFIL, ...PERFIL, usuarios: TOTAL_USUARIOS }, Object.keys(OPERACOES), OPERACOES);
  return {
    stdout: `${markdown}\n`,
    [`${RESULTADOS_DIR}/resumo.md`]: markdown,
    [`${RESULTADOS_DIR}/resultado.json`]: json,
  };
}
