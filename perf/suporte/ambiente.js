// Configuração do teste de desempenho. Os padrões apontam para o ambiente local de desenvolvimento
// (docker-compose.dev.yml) e podem ser trocados por variáveis de ambiente (-e NOME=valor).
export const API_URL = __ENV.API_URL || 'http://localhost:8080';
export const KEYCLOAK_URL = __ENV.KEYCLOAK_URL || 'http://localhost:9090';
export const REALM = 'taskflow-realm';
export const CLIENT_ID = 'taskflow-frontend';
// Endereço de retorno aceito pelo client do frontend; o código de autorização é lido do redirecionamento
export const REDIRECT_URI = __ENV.REDIRECT_URI || 'http://localhost:5173/';

// Administrador do Keycloak de DESENVOLVIMENTO (valores do .env.example; nunca de produção)
export const KC_ADMIN_USER = __ENV.KC_ADMIN_USER || 'admin';
export const KC_ADMIN_PASSWORD = __ENV.KC_ADMIN_PASSWORD || 'admin';

// Perfis de carga. "completo" é o cenário de referência do RNF-001; "curto" serve para conferir o script.
const PERFIS = {
  completo: { organizacoes: 10, membrosPorOrganizacao: 5, tarefasIniciais: 200, rampa: '30s', estavel: '3m', descida: '15s' },
  curto: { organizacoes: 2, membrosPorOrganizacao: 5, tarefasIniciais: 20, rampa: '10s', estavel: '30s', descida: '5s' },
};
export const NOME_PERFIL = __ENV.PERFIL || 'completo';
if (!PERFIS[NOME_PERFIL]) throw new Error(`Perfil desconhecido: ${NOME_PERFIL}`);
export const PERFIL = PERFIS[NOME_PERFIL];
export const TOTAL_USUARIOS = PERFIL.organizacoes * PERFIL.membrosPorOrganizacao;

export const RESULTADOS_DIR = __ENV.RESULTADOS_DIR || 'resultados';
