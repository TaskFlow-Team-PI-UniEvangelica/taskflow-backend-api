import encoding from 'k6/encoding';
import crypto from 'k6/crypto';
import http from 'k6/http';
import { API_URL, PERFIL } from './ambiente.js';
import { criarUsuario, entrar } from './keycloak.js';

export const STATUS = ['pendente', 'em_andamento', 'concluida'];
const PRIORIDADES = ['baixa', 'media', 'alta'];

function chamar(metodo, caminho, token, corpo, esperado, descricao) {
  const r = http.request(metodo, `${API_URL}${caminho}`, corpo === undefined ? null : JSON.stringify(corpo), {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    tags: { fase: 'preparacao' },
  });
  if (r.status !== esperado) {
    throw new Error(`${descricao}: HTTP ${r.status} (esperado ${esperado}) ${String(r.body).slice(0, 200)}`);
  }
  return r;
}

export function novaTarefa(numero, organizationId, responsavelId) {
  return {
    titulo: `Tarefa de carga ${numero}`,
    descricao: 'Criada pelo teste de desempenho',
    status: STATUS[numero % STATUS.length],
    prioridade: PRIORIDADES[numero % PRIORIDADES.length],
    prazo: '2030-12-31',
    idsResponsaveis: [responsavelId],
    organizationId,
  };
}

/** Membros podem criar, editar, mover e retornar tarefas, para que todos exercitem as mesmas rotas. */
function corpoDaOrganizacao(nome) {
  return {
    nome,
    membersCanCreateTasks: true,
    membersCanDeleteTasks: false,
    membersCanDeleteOwnTasks: false,
    membersCanEditAllTasks: true,
    membersCanEditOwnOrAssignedTasks: false,
    membersCanMoveAllTasks: true,
    membersCanMoveOwnOrAssignedTasks: false,
    membersCanChangeDeadlines: true,
    membersCanReturnTasks: true,
    deletedTasksRetentionDays: 0,
  };
}

/**
 * Cria as organizações, os usuários (o primeiro de cada organização é o dono; os demais entram por
 * convite) e as tarefas iniciais. Devolve o que cada usuário virtual precisa para a fase de carga.
 */
export function prepararDados() {
  const execucao = `${Date.now().toString(36)}${encoding.b64encode(crypto.randomBytes(3), 'rawurl').toLowerCase()}`;
  const senha = `Pf${encoding.b64encode(crypto.randomBytes(12), 'rawurl')}9a`;
  const usuarios = [];
  const organizacoes = [];

  for (let o = 0; o < PERFIL.organizacoes; o += 1) {
    const membros = [];
    for (let m = 0; m < PERFIL.membrosPorOrganizacao; m += 1) {
      const email = `perf-${execucao}-o${o}-m${m}@taskflow.test`;
      criarUsuario({ email, nome: `Perf${o}`, sobrenome: `Membro${m}`, senha });
      const sessao = entrar(email, senha);
      // O primeiro acesso à API provisiona o usuário local (UserProvisioningFilter)
      const perfil = chamar('GET', '/user/me', sessao.accessToken, undefined, 200, `Perfil de ${email}`).json();
      if (perfil.email !== email) throw new Error(`Sessão de ${email} pertence a ${perfil.email}`);
      const { id } = perfil;
      membros.push({ email, id, sessao });
    }

    const dono = membros[0];
    const org = chamar('POST', '/organization', dono.sessao.accessToken, corpoDaOrganizacao(`Perf ${execucao} Org ${o}`), 201, 'Criação da organização').json();

    for (const membro of membros.slice(1)) {
      chamar('POST', `/organization/${org.id}/invites`, dono.sessao.accessToken, { email: membro.email, role: 'MEMBER' }, 200, 'Convite');
      const convites = chamar('GET', '/user/me/invites', membro.sessao.accessToken, undefined, 200, 'Convites pendentes').json();
      const convite = convites.find((c) => c.organizationId === org.id);
      if (!convite) throw new Error(`Convite para ${membro.email} não encontrado na organização ${org.id}: ${JSON.stringify(convites).slice(0, 300)}`);
      chamar('POST', `/user/me/invites/${convite.id}/accept`, membro.sessao.accessToken, undefined, 200, 'Aceite do convite');
    }

    // Tarefas iniciais em lotes paralelos, distribuídas entre os três status
    const pedidos = [];
    for (let t = 1; t <= PERFIL.tarefasIniciais; t += 1) {
      const responsavel = membros[t % membros.length];
      pedidos.push(['POST', `${API_URL}/task`, JSON.stringify(novaTarefa(t, org.id, responsavel.id)), {
        headers: { Authorization: `Bearer ${dono.sessao.accessToken}`, 'Content-Type': 'application/json' },
        tags: { fase: 'preparacao' },
      }]);
    }
    for (let i = 0; i < pedidos.length; i += 20) {
      for (const r of http.batch(pedidos.slice(i, i + 20))) {
        if (r.status !== 201) throw new Error(`Tarefa inicial: HTTP ${r.status} ${String(r.body).slice(0, 200)}`);
      }
    }

    organizacoes.push({ id: org.id, nome: org.nome, dono: o * PERFIL.membrosPorOrganizacao });
    for (const membro of membros) usuarios.push({ id: membro.id, organizationId: org.id, sessao: membro.sessao });
  }
  return { execucao, usuarios, organizacoes };
}
