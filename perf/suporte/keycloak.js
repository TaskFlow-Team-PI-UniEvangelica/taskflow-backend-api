import crypto from 'k6/crypto';
import encoding from 'k6/encoding';
import http from 'k6/http';
import { CLIENT_ID, KC_ADMIN_PASSWORD, KC_ADMIN_USER, KEYCLOAK_URL, REALM, REDIRECT_URI } from './ambiente.js';

const TOKEN_URL = `${KEYCLOAK_URL}/realms/${REALM}/protocol/openid-connect/token`;
const PREPARACAO = { tags: { fase: 'preparacao' } };

function exigir(resposta, esperado, descricao) {
  if (resposta.status !== esperado) {
    throw new Error(`${descricao}: HTTP ${resposta.status} (esperado ${esperado}) ${String(resposta.body).slice(0, 200)}`);
  }
  return resposta;
}

function tokenDeAdmin() {
  const r = http.post(`${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`, {
    grant_type: 'password', client_id: 'admin-cli', username: KC_ADMIN_USER, password: KC_ADMIN_PASSWORD,
  }, PREPARACAO);
  return exigir(r, 200, 'Token de administrador do Keycloak').json('access_token');
}

/** Cria um usuário já verificado, com senha definitiva (só no Keycloak de desenvolvimento). */
export function criarUsuario({ email, nome, sobrenome, senha }) {
  const r = http.post(`${KEYCLOAK_URL}/admin/realms/${REALM}/users`, JSON.stringify({
    username: email, email, firstName: nome, lastName: sobrenome, enabled: true, emailVerified: true,
    credentials: [{ type: 'password', value: senha, temporary: false }],
  }), { headers: { Authorization: `Bearer ${tokenDeAdmin()}`, 'Content-Type': 'application/json' }, ...PREPARACAO });
  exigir(r, 201, `Criação do usuário ${email}`);
}

/**
 * Login pelo mesmo fluxo do navegador: Authorization Code com PKCE S256.
 * O client do frontend não permite login direto por senha, e o teste não muda isso.
 */
export function entrar(email, senha) {
  // Cookies isolados por login: sem isso o Keycloak reaproveitaria a sessão SSO do usuário anterior
  const jar = new http.CookieJar();
  const verificador = encoding.b64encode(crypto.randomBytes(48), 'rawurl');
  const desafio = crypto.sha256(verificador, 'base64rawurl');
  const estado = encoding.b64encode(crypto.randomBytes(12), 'rawurl');
  const autorizacao = `${KEYCLOAK_URL}/realms/${REALM}/protocol/openid-connect/auth?client_id=${CLIENT_ID}`
    + `&response_type=code&scope=${encodeURIComponent('openid profile email')}&prompt=login&state=${estado}`
    + `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`
    + `&code_challenge=${desafio}&code_challenge_method=S256`;

  const pagina = exigir(http.get(autorizacao, { jar, ...PREPARACAO }), 200, 'Tela de login do Keycloak');
  const acao = pagina.html().find('#kc-form-login').attr('action');
  if (!acao) throw new Error('Formulário de login do Keycloak não encontrado');

  const envio = http.post(acao, { username: email, password: senha, credentialId: '' }, { redirects: 0, jar, ...PREPARACAO });
  const destino = envio.headers.Location || '';
  const codigo = (destino.match(/[?&]code=([^&]+)/) || [])[1];
  if (envio.status !== 302 || !codigo) throw new Error(`Login de ${email} sem código de autorização (HTTP ${envio.status})`);

  const r = http.post(TOKEN_URL, {
    grant_type: 'authorization_code', client_id: CLIENT_ID, code: decodeURIComponent(codigo),
    redirect_uri: REDIRECT_URI, code_verifier: verificador,
  }, PREPARACAO);
  exigir(r, 200, `Troca do código por token (${email})`);
  return { accessToken: r.json('access_token'), refreshToken: r.json('refresh_token'), obtidoEm: Date.now() };
}

/** Renova o access token (dura 5 minutos no realm) usando o refresh token. */
export function renovar(sessao) {
  const r = http.post(TOKEN_URL, {
    grant_type: 'refresh_token', client_id: CLIENT_ID, refresh_token: sessao.refreshToken,
  }, { tags: { fase: 'renovacao' } });
  exigir(r, 200, 'Renovação do token');
  return { accessToken: r.json('access_token'), refreshToken: r.json('refresh_token'), obtidoEm: Date.now() };
}
