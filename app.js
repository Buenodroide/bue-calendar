/* Bue Calendar — app (GitHub Pages).
 * Conversa com o Apps Script pela API (doPost) e funciona sem internet:
 * guarda os dados no aparelho, enfileira as alterações e envia quando a conexão volta.
 */
// Link da implantação do Apps Script (o que termina em /exec)
const API_URL = 'https://script.google.com/macros/s/AKfycbziTDYez-Ch8_rJBdIYv4BmwlcjV5eiiitWOCk0Fj9gD_kmSeHEnPL2yjDDArfRXNA/exec';

// ===================== utilidades =====================
const NOMES = ['JANEIRO','FEVEREIRO','MARÇO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
// Mesma conversão do servidor: matiz (0–359) -> hexadecimal
const HEX = h => { const s = .68, l = .44, a = s * Math.min(l, 1 - l);
  const f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return ('#' + f(0) + f(8) + f(4)).toUpperCase(); };
const FG = hex => { const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return (0.299 * r + 0.587 * g + 0.114 * b) > 165 ? '#141A24' : '#FFFFFF'; };
const LISTAS = () => S.listas;                       // listas ativas, na ordem da planilha
const FID = () => (S.listas.find(l => l.feriados) || {}).id;
const MISTA = () => HEX(S.sess && S.sess.corMista != null ? S.sess.corMista : S.corMistaPadrao);
const P2 = n => (n < 10 ? '0' : '') + n;
const ISO = (y, m, d) => y + '-' + P2(m) + '-' + P2(d);
const PARSE = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const TOISO = dt => ISO(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
const ADD = (dt, n) => { const r = new Date(dt); r.setDate(r.getDate() + n); return r; };
const NORM = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const esc = s => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const VALIDO = it => it.ini && it.fim && it.desc && it.fim >= it.ini;
const fmtPer = (it, ano) => {
  if (!it.ini && !it.fim) return 'Sem data, a definir';
  const f = s => { if (!s) return '?'; const [y, m, d] = s.split('-'); return d + '/' + m + (Number(y) !== ano ? '/' + y : ''); };
  return it.ini === it.fim ? f(it.ini) : f(it.ini) + ' a ' + f(it.fim);
};
const ICON_CAL = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
const ICON_EDIT = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>';
const ICON_DEL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>';

// ===================== estado =====================
const hoje = new Date(), HOJE = TOISO(hoje);
const S = {
  sess: null, obs: false, anos: [], anoAtual: hoje.getFullYear(), ano: hoje.getFullYear(),
  dados: {}, listas: [], corMistaPadrao: 265, le: null, tab: 'cal', modo: window.innerWidth < 720 ? 'mes' : 'ano', mes: hoje.getMonth(), sel: HOJE,
  edit: null, plano: {}, agenda: null, users: null, verSenhas: false, uEdit: null,
  login: { erro: '', ver: false },
  offline: false, quando: null, conflitos: [], diaAberto: false, diaForm: null, ultimaLista: null,
};
const papel = () => S.obs ? 'obs' : S.sess ? S.sess.papel : null;
const token = () => S.sess ? S.sess.token : null;

// ===================== servidor =====================
class SemRede extends Error {}
let carregando = 0;
function mostrarLoad() { document.getElementById('load').innerHTML = carregando ? '<div class="load"><div class="spin"></div>Carregando…</div>' : ''; }

/** Chamada crua ao Apps Script. */
async function chamar(fn, args) {
  let resp;
  try {
    resp = await fetch(API_URL, { method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn, args: args || [] }) });
  } catch (e) { throw new SemRede('Sem conexão'); }
  let j;
  try { j = await resp.json(); }
  catch (e) { const er = new Error('O servidor do Bue Calendar não respondeu como esperado.'); er.servidorAntigo = true; throw er; }
  if (!j.ok) throw new Error(j.erro);
  return j.r;
}

/** Chamada com indicador de carregamento e tratamento de sessão/rede. */
function api(fn, ...args) {
  carregando++; mostrarLoad();
  return chamar(fn, args).then(r => {
    carregando--; mostrarLoad();
    if (S.offline) ficarOnline();
    return r;
  }, e => {
    carregando--; mostrarLoad();
    if (e instanceof SemRede) { ficarOffline(); throw new Error('Sem internet agora. Tente de novo quando a conexão voltar.'); }
    const m = e.message || String(e);
    if (m.indexOf('SESSAO') >= 0) { sairLocal(); modal('Sessão expirada', ['Entre novamente.']); }
    const er = new Error(m.replace(/^.*?SESSAO:\s*/, '')); er.servidorAntigo = e.servidorAntigo; throw er;
  });
}
function erro(e) { modal('Não foi possível concluir', [esc(e.message)]); }

// ===================== armazenamento no aparelho =====================
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};
function guardarSessao(manter) {
  const st = manter === undefined ? (S.sess.manter ? localStorage : sessionStorage) : (manter ? localStorage : sessionStorage);
  try { localStorage.removeItem('bue_sess'); sessionStorage.removeItem('bue_sess'); st.setItem('bue_sess', JSON.stringify(S.sess)); } catch (e) {}
}
function lerSessao() {
  for (const st of [localStorage, sessionStorage]) {
    try { const o = JSON.parse(st.getItem('bue_sess') || 'null'); if (o && o.exp > Date.now()) return o; } catch (e) {}
  }
  return null;
}
function salvarCache() {
  LS.set('bue_cache', { inicio: { anos: S.anos, anoAtual: S.anoAtual, listas: S.listas, corMistaPadrao: S.corMistaPadrao }, dados: S.dados, quando: S.quando });
}
function sairLocal() {
  try { localStorage.removeItem('bue_sess'); sessionStorage.removeItem('bue_sess'); } catch (e) {}
  LS.del('bue_fila');
  S.sess = null; S.obs = false; S.tab = 'cal'; S.edit = null; S.users = null; S.agenda = null; S.conflitos = []; render();
}

// ===================== fila de alterações =====================
const lerFila = () => LS.get('bue_fila', []);
const gravarFila = f => LS.set('bue_fila', f);
const novoQid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** Dados de um ano como o usuário deve vê-los: os da planilha + as alterações ainda não enviadas. */
function V(ano) {
  const D = S.dados[ano];
  if (!D) return null;
  const fila = lerFila().filter(op => op.ano === ano && op.tipo !== 'pref');
  if (!fila.length) return D;
  const listas = {};
  Object.keys(D.listas).forEach(c => { listas[c] = D.listas[c].map(x => Object.assign({}, x)); });
  fila.forEach(op => {
    const L = listas[op.cat] || (listas[op.cat] = []);
    if (op.tipo === 'excluir') { const i = L.findIndex(x => x.linha === op.linha); if (i >= 0) L.splice(i, 1); return; }
    if (op.linha == null) { L.push({ linha: null, qid: op.qid, ini: op.novo.ini, fim: op.novo.fim, desc: op.novo.desc, pend: true }); return; }
    const x = L.find(y => y.linha === op.linha);
    if (x) Object.assign(x, op.novo, { pend: true });
  });
  return Object.assign({}, D, { listas });
}

let enviando = false;
async function enviarFila() {
  if (enviando || !S.sess) return;
  let fila = lerFila();
  if (!fila.length) return;
  // da preferência de cor, só a última importa
  const ultimaPref = fila.filter(o => o.tipo === 'pref').pop();
  fila = fila.filter(o => o.tipo !== 'pref' || o === ultimaPref);
  enviando = true;
  try {
    const r = await chamar('apiEnviarFila', [token(), fila]);
    if (S.offline) { S.offline = false; }
    Object.keys(r.dados || {}).forEach(a => { S.dados[a] = r.dados[a]; });
    S.quando = Date.now();
    const env = new Set(fila.map(o => o.qid));
    gravarFila(lerFila().filter(o => !env.has(o.qid)));     // mantém o que foi feito durante o envio
    const ok = r.res.filter(x => x.status === 'ok').length;
    const conflitos = r.res.filter(x => x.status === 'conflito').map(x => ({ op: fila[x.i], atual: x.atual, linhaAtual: x.linhaAtual }));
    const erros = r.res.filter(x => x.status === 'erro').map(x => (fila[x.i].novo ? fila[x.i].novo.desc + ': ' : '') + x.erro);
    for (const a of new Set(conflitos.map(c => c.op.ano))) { try { S.dados[a] = await chamar('apiDadosAno', [a]); } catch (e) {} }
    salvarCache();
    S.conflitos = S.conflitos.concat(conflitos);
    S.agenda = null;
    render();
    if (erros.length) modal('Algumas alterações não foram gravadas', [ul(erros)]);
    else if (S.conflitos.length) mostrarConflito();
    else if (S.avisarEnvio && ok) modal('Conexão restabelecida', [ok + ' alteração(ões) enviada(s) para a planilha.']);
    S.avisarEnvio = false;
  } catch (e) {
    if (e instanceof SemRede) ficarOffline();
    else if ((e.message || '').indexOf('SESSAO') >= 0) { modal('Sessão expirada', ['Entre novamente para enviar as alterações pendentes.']); }
    else modal('Não foi possível enviar as alterações', [esc(e.message)]);
  } finally { enviando = false; }
}

/** Registra uma alteração (com ou sem internet) e tenta enviar. */
function enfileirar(op) {
  const f = lerFila(); op.qid = op.qid || novoQid(); f.push(op); gravarFila(f);
  render();
  if (!S.offline) enviarFila();
}

// ===================== conflitos =====================
function mostrarConflito() {
  const c = S.conflitos[0]; if (!c) return;
  const op = c.op, desc = (op.base && op.base.desc) || (op.novo && op.novo.desc) || '';
  const minha = op.tipo === 'excluir' ? 'Excluído' : fmtPer(op.novo, 0) + (op.novo.desc !== desc ? ' · ' + op.novo.desc : '');
  const planilha = c.atual ? fmtPer(c.atual, 0) + (c.atual.desc !== desc ? ' · ' + c.atual.desc : '') : 'Excluído por outra pessoa';
  acaoModal = null;
  document.getElementById('modal').innerHTML = `<div class="overlay"><div class="modal" role="dialog" aria-modal="true">
    <div class="h2">Conflito em "${esc(desc)}"</div>
    <div style="font-size:14px;color:#3C4657">${op.tipo === 'excluir' ? 'Você excluiu este evento' : 'Você alterou este evento'} sem internet, mas outra pessoa também o mudou na planilha nesse meio tempo. Nada foi gravado por cima: escolha o que vale.</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px">
      <div style="border:2px solid #174EA6;border-radius:10px;padding:12px"><div style="font-size:12px;font-weight:700;color:#174EA6;text-transform:uppercase">Sua versão</div>
        <div style="font-size:15px;font-weight:600;margin-top:6px">${esc(minha)}</div></div>
      <div style="border:2px solid #C9D4E8;border-radius:10px;padding:12px"><div style="font-size:12px;font-weight:700;color:#5B6577;text-transform:uppercase">Na planilha agora</div>
        <div style="font-size:15px;font-weight:600;margin-top:6px">${esc(planilha)}</div></div>
    </div>
    <div class="row" style="justify-content:flex-end"><button class="btn b2" data-a="conflitoPlanilha">Ficar com a da planilha</button>
      <button class="btn b1" data-a="conflitoMinha">${op.tipo === 'excluir' ? 'Excluir mesmo assim' : 'Ficar com a minha'}</button></div>
  </div></div>`;
}
function proximoConflito() { fecharModal(); S.conflitos.shift(); render(); if (S.conflitos.length) mostrarConflito(); }

// ===================== instalar o app =====================
// Só em smartphones e tablets, e só se o app ainda não estiver instalado.
const UA = navigator.userAgent || '';
const EH_IOS = /iPhone|iPad|iPod/i.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const EH_ANDROID = /Android/i.test(UA);
const EH_MOVEL = EH_IOS || EH_ANDROID;
const JA_INSTALADO = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
let pedidoInstalar = null;                       // evento do Android/Chrome que abre a instalação
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); pedidoInstalar = e; render(); });
window.addEventListener('appinstalled', () => {
  pedidoInstalar = null; render();
  modal('App instalado', ['O Bue Calendar foi adicionado à tela de início. Abra pelo ícone para usar em tela cheia, inclusive sem internet.']);
});
const mostrarInstalar = () => EH_MOVEL && !JA_INSTALADO();

// ===================== conexão =====================
let tentativa = null;
function agendarTentativa() {
  clearTimeout(tentativa);
  tentativa = setTimeout(async () => {
    try { aplicarInicio(await chamar('apiInicio', [])); ficarOnline(); } catch (e) { agendarTentativa(); }
  }, 20000);
}
function ficarOffline() { if (!S.offline) { S.offline = true; S.avisarEnvio = true; render(); } agendarTentativa(); }
function ficarOnline() { clearTimeout(tentativa); if (S.offline) { S.offline = false; render(); } enviarFila(); }
window.addEventListener('online', () => { chamar('apiInicio', []).then(r => { aplicarInicio(r); ficarOnline(); }).catch(() => {}); });
window.addEventListener('offline', () => ficarOffline());

// ===================== modal =====================
let acaoModal = null;
function modal(titulo, paragrafos, opts = {}) {
  acaoModal = opts.acao || null;
  document.getElementById('modal').innerHTML = `<div class="overlay"><div class="modal" role="dialog" aria-modal="true">
    <div class="h2">${esc(titulo)}</div>
    ${paragrafos.map(p => `<div style="font-size:14px;line-height:1.45">${p}</div>`).join('')}
    <div class="row" style="justify-content:center;margin-top:6px">
      ${opts.acao ? `<button class="btn b2" data-a="fecharModal" style="min-width:120px">Cancelar</button>
                     <button class="btn b1" data-a="acaoModal" style="min-width:140px">${esc(opts.acaoLabel)}</button>`
                  : `<button class="btn b1" data-a="fecharModal" style="min-width:140px">${esc(opts.botao || 'Entendido')}</button>`}
    </div></div></div>`;
}
function fecharModal() { document.getElementById('modal').innerHTML = ''; acaoModal = null; }
const ul = itens => itens.length ? '<ul>' + itens.map(i => `<li>${esc(i)}</li>`).join('') + '</ul>' : '';

// ===================== dados =====================
function aplicarInicio(r) {
  S.anos = r.anos; S.anoAtual = r.anoAtual; S.listas = r.listas; S.corMistaPadrao = r.corMistaPadrao;
  if (!S.anos.includes(S.ano)) S.ano = S.anos.includes(S.anoAtual) ? S.anoAtual : S.anos[S.anos.length - 1];
}
async function carregarAnos() {
  try { aplicarInicio(await api('apiInicio')); salvarCache(); }
  catch (e) { if (!S.anos.length) throw e; }               // sem internet: usa o que está guardado
}
async function carregarAno(ano, forcar) {
  if (!forcar && S.dados[ano] && !S.offline) return S.dados[ano];
  if (S.offline && S.dados[ano]) return S.dados[ano];
  try { S.dados[ano] = await api('apiDadosAno', ano); S.quando = Date.now(); salvarCache(); }
  catch (e) { if (!S.dados[ano]) throw new Error(S.offline ? `Os dados de ${ano} ainda não foram abertos neste aparelho com internet.` : e.message); }
  return S.dados[ano];
}

// ===================== telas =====================
function render() {
  const app = document.getElementById('app');
  if (!S.sess && !S.obs) { app.innerHTML = telaLogin(); return; }
  const p = papel();
  const tabs = p === 'obs' ? [['cal','Calendário']]
    : [['cal','Calendário'],['listas','Listas'],['plan','Planejar próximo ano'],['agenda','Agenda Google']].concat(p === 'admin' ? [['users','Usuários']] : []);
  if (!tabs.some(t => t[0] === S.tab)) S.tab = 'cal';
  const soOnline = { plan: 'Copiar eventos para o próximo ano mexe em duas abas da planilha.', agenda: 'A sincronização conversa com o Google Agenda.', users: 'Os usuários ficam guardados no servidor.' };
  const corpo = S.offline && soOnline[S.tab]
    ? `<div class="card" style="padding:24px"><div class="h2">Esta área precisa de internet</div>
        <div class="muted" style="margin-top:6px;font-size:14px">${soOnline[S.tab]} Enquanto isso, você pode consultar o calendário e editar os eventos nas Listas; as mudanças são enviadas quando a conexão voltar.</div></div>`
    : { cal: telaCal, listas: telaListas, plan: telaPlano, agenda: telaAgenda, users: telaUsuarios }[S.tab]();
  const nFila = lerFila().filter(o => o.tipo !== 'pref').length;
  const q = S.quando ? new Date(S.quando) : null;
  const quando = q ? (TOISO(q) === HOJE ? 'hoje' : P2(q.getDate()) + '/' + P2(q.getMonth() + 1)) + ' às ' + P2(q.getHours()) + ':' + P2(q.getMinutes()) : '';
  const faixa = S.offline
    ? `<div role="status" class="faixa off"><b>Sem internet</b><span>Mostrando os dados salvos${quando ? ' ' + quando : ''}.</span><b>${nFila ? nFila + ' alteração(ões) aguardando envio.' : 'Nenhuma alteração pendente.'}</b></div>`
    : nFila ? `<div role="status" class="faixa on">Enviando ${nFila} alteração(ões)…</div>` : '';
  app.innerHTML = `<div class="wrap">
    <div class="row between">
      <div class="row" style="gap:12px"><div class="logo">${ICON_CAL}</div>
        <div><div class="h1">Bue Calendar</div><div class="muted">Hoje: ${P2(hoje.getDate())}/${P2(hoje.getMonth() + 1)}/${hoje.getFullYear()}</div></div></div>
      <div class="row">
        <label for="ano" class="muted">Ano</label>
        <select id="ano" class="inp" style="width:auto;font-weight:600" data-c="ano">
          ${S.anos.map(a => `<option value="${a}" ${a === S.ano ? 'selected' : ''}>${a}</option>`).join('')}
        </select>
        ${p !== 'obs' && !S.offline ? `<button class="btn b2" data-a="criarProximo">+ Criar ${S.ano + 1}</button>` : ''}
        <button class="btn b2" data-a="ajuda" aria-label="Instruções de uso">?</button>
        ${p !== 'obs' ? `<button class="ico" data-a="config" aria-label="Configurações" title="Configurações"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>` : ''}
        <span class="chip" style="${p === 'admin' ? 'background:#174EA6;color:#fff' : 'background:#EEF1F5;color:#3C4657'};font-size:12px">${p === 'obs' ? 'Observador' : esc(S.sess.nome)}</span>
        <button class="btn b2" data-a="sair">${p === 'obs' ? 'Entrar' : 'Sair'}</button>
      </div>
    </div>
    <nav class="tabs">${tabs.map(([id, l]) => `<button class="tab ${S.tab === id ? 'on' : ''}" data-a="tab" data-v="${id}">${l}</button>`).join('')}</nav>
    ${faixa}
    ${corpo}
  </div>`;
}

function telaLogin() {
  return `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px">
  <div class="card" style="width:100%;max-width:400px;padding:28px;display:flex;flex-direction:column;gap:14px">
    <div class="row" style="gap:12px"><div class="logo" style="width:44px;height:44px">${ICON_CAL}</div>
      <div><div class="h1">Bue Calendar</div><div class="muted">Calendário Familiar</div></div></div>
    <label class="lbl" style="flex:none">Usuário<input id="lgNome" class="inp" autocomplete="username"></label>
    <label class="lbl" style="flex:none">Senha
      <div class="row" style="flex-wrap:nowrap"><input id="lgSenha" class="inp" type="${S.login.ver ? 'text' : 'password'}" autocomplete="current-password">
      <button class="btn b2" style="flex:none;padding:0 12px" data-a="verSenhaLogin">${S.login.ver ? 'Ocultar' : 'Mostrar'}</button></div></label>
    <label class="chk"><input id="lgManter" type="checkbox">Manter-me conectado por 30 dias</label>
    ${S.login.erro ? `<div class="err">${esc(S.login.erro)}</div>` : ''}
    <button class="btn b1" data-a="entrar">Entrar</button>
    <div class="row" style="color:#8A93A3;font-size:12px;flex-wrap:nowrap"><span style="flex:1;height:1px;background:#E3E7EE"></span>ou<span style="flex:1;height:1px;background:#E3E7EE"></span></div>
    <button class="btn b2" data-a="observador">Acesso como observador</button>
    ${mostrarInstalar() ? `<button class="btn b2" data-a="instalar" style="display:flex;align-items:center;justify-content:center;gap:8px">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5"/><rect x="4" y="17" width="16" height="4" rx="1"/></svg>Instalar app</button>` : ''}
    <div class="muted" style="text-align:center;font-size:12px">O observador vê o calendário completo, mas não altera nada.</div>
    ${S.offline ? '<div class="faixa off" style="font-size:12px">Sem internet: o observador vê os dados salvos neste aparelho. Para entrar com um usuário, é preciso estar conectado.</div>' : ''}
  </div></div>`;
}

// ---------- calendário ----------
function mapaDias(ano) {
  const D = V(ano), mapa = {};
  if (!D) return mapa;
  LISTAS().forEach(l => (D.listas[l.id] || []).forEach(it => {
    if (!VALIDO(it)) return;
    for (let dt = PARSE(it.ini); dt <= PARSE(it.fim); dt = ADD(dt, 1)) {
      if (dt.getFullYear() !== ano) continue;
      const key = TOISO(dt), o = mapa[key] || (mapa[key] = { cnt: {}, evs: [] });
      o.cnt[l.id] = (o.cnt[l.id] || 0) + 1;
      o.evs.push({ cat: l.nome, catId: l.id, key: it.linha != null ? String(it.linha) : 'q' + it.qid, pend: !!it.pend,
        hex: l.hex, desc: it.desc, ini: it.ini, fim: it.fim, periodo: fmtPer(it, ano) });
    }
  }));
  return mapa;
}
function diasHtml(ano, mi, mapa, lg) {
  const cor = {}; LISTAS().forEach(l => { cor[l.id] = l.hex; }); const mix = MISTA();
  const first = new Date(ano, mi, 1).getDay(), last = new Date(ano, mi + 1, 0).getDate();
  let h = '';
  for (let i = 0; i < first; i++) h += `<span class="d x${lg ? ' lg' : ''}"></span>`;
  for (let d = 1; d <= last; d++) {
    const key = ISO(ano, mi + 1, d), o = mapa[key], dow = (first + d - 1) % 7;
    let c = 'd', bg = (dow === 0 || dow === 6) ? '#EEF1F5' : '#FFFFFF';
    if (o) {
      const ks = Object.keys(o.cnt);
      if (ks.length > 1) { c = 'd m'; bg = mix; } else bg = cor[ks[0]];
      if (ks.some(k => o.cnt[k] > 1)) c += ' blk';
    }
    if (lg) c += ' lg'; if (key === HOJE) c += ' hoje'; if (key === S.sel) c += ' sel';
    h += `<button class="${c}" style="background:${bg};color:${bg === '#FFFFFF' || bg === '#EEF1F5' ? '#1F2633' : FG(bg)}" data-a="dia" data-v="${key}" aria-label="${d} de ${NOMES[mi].toLowerCase()}">${d}</button>`;
  }
  return h;
}
function telaCal() {
  const ano = S.ano, mapa = mapaDias(ano);
  const cab = l => `<div class="wk wkh">${(l ? ['DOM','SEG','TER','QUA','QUI','SEX','SAB'] : ['D','S','T','Q','Q','S','S']).map(x => `<span>${x}</span>`).join('')}</div>`;
  const grade = S.modo === 'mes'
    ? `<div class="card"><div class="row between" style="margin-bottom:10px;flex-wrap:nowrap">
         <button class="ico" data-a="mes" data-v="-1" aria-label="Mês anterior"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 6l-6 6 6 6"/></svg></button>
         <div style="font-size:17px;font-weight:700">${NOMES[S.mes]} ${ano}</div>
         <button class="ico" data-a="mes" data-v="1" aria-label="Próximo mês"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg></button></div>
         ${cab(true)}<div class="wk" style="gap:4px">${diasHtml(ano, S.mes, mapa, true)}</div></div>`
    : `<div class="cal-grid">${NOMES.map((n, mi) => `<div class="card" style="padding:12px">
         <button data-a="abrirMes" data-v="${mi}" style="border:0;background:none;padding:0;font:700 13px Inter,sans-serif;margin-bottom:8px;cursor:pointer;color:#1F2633">${n}</button>
         ${cab(false)}<div class="wk">${diasHtml(ano, mi, mapa, false)}</div></div>`).join('')}</div>`;
  const sd = PARSE(S.sel), evs = sd.getFullYear() === ano && mapa[S.sel] ? mapa[S.sel].evs : [];
  const pode = papel() !== 'obs';
  const legenda = `<div class="row" style="gap:6px;font-size:12px">${LISTAS().map(l => `<span class="chip" style="background:${l.hex};color:${FG(l.hex)}">${esc(l.nome)}</span>`).join('')}
        <span class="chip" style="background:${MISTA()};color:${FG(MISTA())}">Mais de uma lista</span>
        <span class="row" style="gap:6px;color:#3C4657"><span style="width:8px;height:8px;border-radius:50%;background:#C21F1F;display:inline-block"></span>Conflito na mesma lista</span></div>`;
  return `<div class="row" style="align-items:flex-start;gap:16px">
    <div style="flex:999 1 560px;min-width:0;display:flex;flex-direction:column;gap:12px">
      <div class="row"><button class="tab ${S.modo === 'ano' ? 'on' : ''}" data-a="modo" data-v="ano">Ano inteiro</button>
        <button class="tab ${S.modo === 'mes' ? 'on' : ''}" data-a="modo" data-v="mes">Mês</button>
        <button class="btn b2" style="margin-left:auto" data-a="hoje">Hoje</button></div>
      ${grade}
      ${pode ? '' : legenda}
    </div>
    ${S.diaAberto ? `<aside class="card diasel" style="flex:1 1 300px;display:flex;flex-direction:column;gap:12px">
      <div class="row" style="flex-wrap:nowrap;align-items:flex-start">
        <div style="flex:1;min-width:0">
          <div class="muted" style="font-size:12px;text-transform:uppercase;letter-spacing:.06em">${S.sel === HOJE ? 'Hoje' : 'Dia selecionado'}</div>
          <div style="font-size:21px;font-weight:700">${P2(sd.getDate())} de ${NOMES[sd.getMonth()].toLowerCase()} de ${sd.getFullYear()}</div>
        </div>
        ${pode ? '<button class="bx verde" data-a="diaNovo" aria-label="Incluir evento neste dia" title="Incluir evento neste dia">+</button>' : ''}
        <button class="bx verm" data-a="fecharDia" aria-label="Fechar o cartão do dia" title="Fechar">×</button>
      </div>
      ${S.diaForm && S.diaForm.modo === 'novo' ? formDia(null) : ''}
      ${evs.length ? evs.map(e => S.diaForm && S.diaForm.modo === 'editar' && S.diaForm.cat === e.catId && S.diaForm.key === e.key
          ? formDia(e)
          : `<div class="ev" style="flex-direction:row;align-items:flex-start;gap:8px">
            <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:4px">
              <span class="chip" style="align-self:flex-start;background:${e.hex};color:${FG(e.hex)}">${esc(e.cat)}</span>
              <span style="font-size:14px;font-weight:600">${esc(e.desc)}</span><span class="muted" style="font-size:12px">${e.periodo}</span>
              ${e.pend ? '<span class="chip" style="align-self:flex-start;background:#FFF3D6;color:#8A5A00">aguardando envio</span>' : ''}
            </div>
            ${pode ? `<button class="bm" data-a="diaEditar" data-v="${e.catId}|${e.key}" aria-label="Editar ou duplicar ${esc(e.desc)}" title="Editar ou duplicar">${ICON_EDIT}</button>
              <button class="bm menos" data-a="diaExcluir" data-v="${e.catId}|${e.key}" aria-label="Excluir ${esc(e.desc)}" title="Excluir">−</button>` : ''}
          </div>`).join('')
        : (S.diaForm ? '' : '<div class="muted" style="font-size:14px">Nenhum evento neste dia.</div>')}
      ${pode ? `<div style="border-top:1px solid #EDF0F4;padding-top:12px">${legenda}</div>` : ''}
    </aside>` : ''}
  </div>`;
}

/** Formulário do cartão do dia: mesmos campos da inclusão nas Listas. e = null para evento novo. */
function formDia(e) {
  const novo = !e, d = novo ? { desc: '', ini: S.sel, fim: S.sel } : e;
  const padrao = S.ultimaLista && S.listas.some(l => l.id === S.ultimaLista) ? S.ultimaLista
    : (S.listas.find(l => !l.feriados) || S.listas[0] || {}).id;
  return `<div class="ev" style="gap:8px;border:2px solid ${novo ? '#1E8E3E' : '#174EA6'}">
    <div style="font-size:14px;font-weight:700">${novo ? 'Novo evento' : 'Editar ou duplicar evento'}</div>
    ${novo ? `<label class="lbl" style="flex:none">Lista<select id="dLista" class="inp">${S.listas.map(l => `<option value="${l.id}" ${l.id === padrao ? 'selected' : ''}>${esc(l.nome)}</option>`).join('')}</select></label>`
           : `<span class="chip" style="align-self:flex-start;background:${e.hex};color:${FG(e.hex)}">${esc(e.cat)}</span>`}
    <label class="lbl" style="flex:none">Descrição<input id="dDesc" class="inp" value="${esc(d.desc)}"></label>
    <div class="row"><label class="lbl">Início<input id="dIni" class="inp" type="date" value="${d.ini || ''}"></label>
      <label class="lbl">Fim<input id="dFim" class="inp" type="date" value="${d.fim || ''}"></label></div>
    <div class="row">
      <button class="btn b1" data-a="diaSalvar">Salvar</button>
      ${novo ? '' : '<button class="btn b2" data-a="diaDuplicar" title="Cria uma cópia com os dados do formulário">Duplicar</button>'}
      <button class="btn b2" data-a="diaCancelar">Cancelar</button>
    </div>
    ${novo ? '' : '<div class="muted" style="font-size:12px">Para duplicar em outra data, mude as datas e toque em Duplicar: o evento original fica como está.</div>'}
  </div>`;
}

// ---------- listas ----------
function telaListas() {
  const D = V(S.ano); if (!D) return '<div class="card muted">Os dados deste ano ainda não foram abertos neste aparelho com internet.</div>';
  const novaLista = S.le && S.le.id === 'novo';
  return `<div class="cards3">${LISTAS().map(l => {
    const cat = l.id, itens = (D.listas[cat] || []).slice();
    const novo = S.edit && S.edit.cat === cat && S.edit.key === null;
    const editLista = S.le && S.le.id === cat;
    return `<div class="card" style="display:flex;flex-direction:column;gap:4px">
      ${editLista ? formLista() : `<div class="row" style="margin-bottom:6px;flex-wrap:nowrap">
        <span class="sw" style="width:14px;height:14px;border-radius:50%;background:${l.hex}"></span>
        <div style="flex:1;min-width:0"><div style="font-size:15px;font-weight:700">${esc(l.nome)}</div><div class="muted" style="font-size:12px">${itens.length} item(ns) · ${l.hex}</div></div>
        ${S.offline ? '' : `<button class="ico" data-a="editarLista" data-v="${cat}" aria-label="Editar título e cor da lista">${ICON_EDIT}</button>`}
        <button class="btn b2" style="padding:6px 12px" data-a="novo" data-v="${cat}">+ Novo</button></div>`}
      ${novo ? `<div class="item">${formItem({ ini: '', fim: '', desc: '' })}</div>` : ''}
      ${itens.map(it => {
        const key = it.linha != null ? String(it.linha) : 'q' + it.qid;
        const ed = S.edit && S.edit.cat === cat && S.edit.key === key;
        const ruim = it.ini && it.fim && it.fim < it.ini;
        return `<div class="item">${ed ? formItem(it) : `<div class="row" style="flex-wrap:nowrap">
          <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600;${ruim ? 'color:#A11B1B' : ''}">${esc(it.desc || '(sem descrição)')}</div>
          ${it.pend ? '<span class="chip" style="background:#FFF3D6;color:#8A5A00">aguardando envio</span>' : ''}
          <div class="muted" style="font-size:12px">${fmtPer(it, S.ano)}${ruim ? ' · fim antes do início' : ''}</div></div>
          <button class="ico" data-a="editar" data-v="${cat}|${key}" aria-label="Editar">${ICON_EDIT}</button></div>`}</div>`;
      }).join('')}
    </div>`;
  }).join('')}
    <div class="card" style="border-style:dashed;display:flex;flex-direction:column;gap:8px">
      ${novaLista ? '<div style="font-size:15px;font-weight:700">Nova lista</div>' + formLista()
        : S.offline ? '<div style="font-size:13px;color:#6B4700">Criar listas e mudar título ou cor precisa de internet. Os eventos podem ser editados normalmente.</div>'
        : `<button class="btn b2" style="min-height:88px;border-style:dashed" data-a="novaLista">+ Nova lista</button>
           <div class="muted" style="font-size:12px">Cada lista vira uma agenda no Google, com a cor escolhida aqui.</div>`}
    </div></div>`;
}
function formLista() {
  const f = S.le, hex = HEX(f.h);
  return `<div style="display:flex;flex-direction:column;gap:8px;padding:4px 0 10px;border-bottom:1px solid #EDF0F4">
    <label class="lbl" style="flex:none">Título da lista<input id="lNome" class="inp" value="${esc(f.nome)}"></label>
    <label class="lbl" style="flex:none">Cor<input id="lH" class="hue" type="range" min="0" max="359" step="1" value="${f.h}" data-i="hueLista" aria-label="Escolher cor"></label>
    <div class="row" style="gap:10px"><span id="lSw" class="sw" style="width:36px;height:36px;border-radius:8px;background:${hex}"></span>
      <span id="lHex" class="mono">${hex}</span></div>
    <div class="row"><button class="btn b1" data-a="salvarLista">Salvar lista</button><button class="btn b2" data-a="cancelarLista">Cancelar</button>
      ${f.id !== 'novo' ? '<button class="btn b3" style="margin-left:auto" data-a="excluirLista">Excluir lista</button>' : ''}</div></div>`;
}
function formItem(it) {
  return `<div class="row" style="padding:8px 0">
    <label class="lbl" style="flex-basis:100%">Descrição<input id="fDesc" class="inp" value="${esc(it.desc)}"></label>
    <label class="lbl">Início<input id="fIni" class="inp" type="date" value="${it.ini}"></label>
    <label class="lbl">Fim<input id="fFim" class="inp" type="date" value="${it.fim}"></label>
    <div class="row" style="width:100%"><button class="btn b1" data-a="salvarItem">Salvar</button>
      <button class="btn b2" data-a="cancelarItem">Cancelar</button>
      ${it.linha || it.qid ? '<button class="btn b3" style="margin-left:auto" data-a="excluirItem">Excluir</button>' : ''}</div></div>`;
}

// ---------- planejamento ----------
function itensPlano() {
  const D = V(S.ano), prox = S.ano + 1, P = V(prox);
  const existentes = new Set(P ? LISTAS().flatMap(l => (P.listas[l.id] || []).map(x => NORM(x.desc))) : []);
  const out = [];
  LISTAS().filter(l => !l.feriados).forEach(l => (D.listas[l.id] || []).forEach(it => {
    const cat = l.id;
    if (!it.desc || it.linha == null) return;   // eventos ainda não enviados não entram no planejamento
    const k = cat + '|' + it.linha, s = S.plano[k] || { levar: false, datas: true }, existe = existentes.has(NORM(it.desc));
    let destino = 'Não selecionado', cor = '#6B7487';
    if (existe) { destino = 'Já existe em ' + prox + ' (não será copiado)'; cor = '#8A5A00'; }
    else if (s.levar) {
      if (s.datas && it.ini) { const sh = x => x ? (Number(x.slice(0, 4)) + 1) + x.slice(4) : ''; destino = '→ ' + fmtPer({ ini: sh(it.ini), fim: sh(it.fim) }, 0); cor = '#11643A'; }
      else { destino = '→ Sem data, a definir'; cor = '#174EA6'; }
    }
    out.push({ k, cat, it, nome: l.nome, hex: l.hex, s, existe, destino, cor });
  }));
  return out;
}
function telaPlano() {
  if (!S.dados[S.ano]) return '';
  const prox = S.ano + 1, lista = itensPlano();
  const vai = lista.filter(p => p.s.levar && !p.existe).length, dup = lista.filter(p => p.s.levar && p.existe).length;
  return `<div style="display:flex;flex-direction:column;gap:12px">
    <div class="card"><div class="h2">Levar eventos de ${S.ano} para ${prox}</div>
      <div class="muted" style="margin-top:4px">Marque "Levar" para copiar o evento. Marque também "Com datas" para ele ir com a data em ${prox}; sem isso, vai sem data, para você definir depois.</div></div>
    <div class="plan-grid">${lista.map(p => `<div class="card" style="padding:12px;display:flex;flex-direction:column;gap:6px">
      <div class="row between" style="align-items:flex-start;flex-wrap:nowrap"><span style="font-size:14px;font-weight:600">${esc(p.it.desc)}</span><span class="chip" style="flex:none;background:${p.hex};color:${FG(p.hex)}">${esc(p.nome)}</span></div>
      <span class="muted" style="font-size:12px">${fmtPer(p.it, S.ano)}</span>
      <div class="row" style="gap:14px"><label class="chk"><input type="checkbox" data-c="levar" data-v="${p.k}" ${p.s.levar ? 'checked' : ''}>Levar</label>
        <label class="chk"><input type="checkbox" data-c="datas" data-v="${p.k}" ${p.s.datas ? 'checked' : ''}>Com datas</label></div>
      <span style="font-size:13px;font-weight:600;color:${p.cor}">${p.destino}</span></div>`).join('')}</div>
    <div class="card row between" style="position:sticky;bottom:8px">
      <span class="muted">${vai} a copiar · ${dup} marcados já existem em ${prox}</span>
      <div class="row">${FID() ? '<button class="btn b2" data-a="feriados">Transferir feriados</button>' : ''}
        <button class="btn b1" data-a="copiar">Copiar para ${prox}</button></div></div></div>`;
}

// ---------- agenda ----------
function telaAgenda() {
  if (!S.agenda) return '<div class="card muted">Consultando a Agenda Google…</div>';
  const pendAg = S.agenda.agendas.some(a => a.tipo !== 'ok');
  return `<div style="display:flex;flex-direction:column;gap:12px">
    <div class="card" style="display:flex;flex-direction:column;gap:10px">
      <div class="row between"><div><div class="h2">Agendas do Google</div>
        <div class="muted">Uma agenda por lista, na cor definida no Bue Calendar. Mudar a cor no Google não altera o app.</div></div>
        ${pendAg ? '<button class="btn b1" data-a="aplicarAgendas">Aplicar nas agendas</button>' : ''}</div>
      ${S.agenda.agendas.map(a => `<div class="row" style="gap:10px;padding:6px 0;border-top:1px solid #EDF0F4">
        <span class="sw" style="width:22px;height:22px;background:${a.hex}"></span>
        <span style="font-weight:600;flex:1 1 160px">${esc(a.nome)}</span><span class="mono">${a.hex}</span>
        <span style="font-size:13px;font-weight:600;flex:1 1 220px;color:${a.tipo === 'ok' ? '#11643A' : a.tipo === 'excluir' ? '#A11B1B' : a.tipo === 'criar' ? '#11643A' : '#174EA6'}">${esc(a.status)}</span></div>`).join('')}
    </div>
    <div class="card row between"><span class="muted">Cada ano é sincronizado separadamente. Ao sincronizar qualquer ano, as mudanças nas agendas acima também são aplicadas.</span>
      <button class="btn b2" data-a="recarregarAgenda">Atualizar prévia</button></div>
    <div class="cards3">${S.agenda.anos.map(g => {
      const pend = g.add.length + g.rem.length > 0;
      const linhas = g.add.slice(0, 6).map(x => `<div style="font-size:13px;color:#11643A">+ ${esc(x.titulo)} · ${fmtPer(x, g.ano)}</div>`).join('')
        + (g.add.length > 6 ? `<div style="font-size:13px;color:#11643A">+ mais ${g.add.length - 6}</div>` : '')
        + g.rem.slice(0, 6).map(x => `<div style="font-size:13px;color:#A11B1B">− ${esc(x.titulo)} · ${fmtPer({ ini: x.ini, fim: x.ini }, g.ano)}</div>`).join('')
        + (g.rem.length > 6 ? `<div style="font-size:13px;color:#A11B1B">− mais ${g.rem.length - 6}</div>` : '')
        + (g.fora.length ? `<div style="font-size:13px;color:#8A5A00">Fora da agenda: ${esc(g.fora.join('; '))}</div>` : '')
        + g.erros.map(e => `<div class="err">${esc(e)}</div>`).join('');
      return `<div class="card" style="display:flex;flex-direction:column;gap:10px">
        <div class="row between"><span style="font-size:22px;font-weight:700">${g.ano}</span>
          <span class="chip" style="background:#EEF1F5;color:#3C4657">${g.ano === S.anoAtual ? 'Ano corrente' : 'Planejamento'}</span></div>
        <div class="row"><div class="stat" style="background:#E7F6EE;color:#11643A"><b>+${g.add.length}</b>a adicionar</div>
          <div class="stat" style="background:#FDECEC;color:#A11B1B"><b>−${g.rem.length}</b>a remover</div>
          <div class="stat" style="background:#F1F3F7;color:#5B6577"><b style="color:#1F2633">${g.ok}</b>em dia</div></div>
        ${linhas}
        ${pend ? `<button class="btn b1" style="align-self:flex-start" data-a="sinc" data-v="${g.ano}" ${g.erros.length ? 'disabled' : ''}>Sincronizar ${g.ano}</button>`
               : `<div style="font-weight:600;color:#11643A">Agenda em dia para ${g.ano}</div>`}
      </div>`;
    }).join('')}</div></div>`;
}

// ---------- usuários ----------
function telaUsuarios() {
  if (!S.users) return '<div class="card muted">Carregando usuários…</div>';
  return `<div style="display:flex;flex-direction:column;gap:12px">
    <div class="card row between"><div><div class="h2">Usuários</div><div class="muted">Visível somente para o Admin.</div></div>
      <button class="btn b2" data-a="verSenhas">${S.verSenhas ? 'Ocultar senhas' : 'Mostrar senhas'}</button></div>
    <div class="card">${S.users.map(u => {
      const adm = u.nome === 'Admin';
      if (S.uEdit === u.nome) return `<div class="item"><div class="row" style="padding:6px 0">
        <label class="lbl">Usuário<input id="uNome" class="inp" value="${esc(u.nome)}" ${adm ? 'disabled' : ''}></label>
        <label class="lbl">Senha<input id="uSenha" class="inp" value="${esc(u.senha)}"></label>
        <div class="row" style="width:100%"><button class="btn b1" data-a="salvarUser">Salvar</button><button class="btn b2" data-a="cancelarUser">Cancelar</button></div></div></div>`;
      return `<div class="item"><div class="row" style="flex-wrap:nowrap">
        <div style="flex:1;min-width:0"><div style="font-size:15px;font-weight:600">${esc(u.nome)}
          <span class="chip" style="${adm ? 'background:#174EA6;color:#fff' : 'background:#EEF1F5;color:#3C4657'}">${adm ? 'Administrador' : 'Editor'}</span></div>
          <div class="muted" style="font-family:ui-monospace,monospace">Senha: ${S.verSenhas ? esc(u.senha) : '••••••••'}</div></div>
        <button class="ico" data-a="editarUser" data-v="${esc(u.nome)}" aria-label="Editar">${ICON_EDIT}</button>
        ${adm ? '' : `<button class="ico" style="color:#A11B1B" data-a="excluirUser" data-v="${esc(u.nome)}" aria-label="Excluir">${ICON_DEL}</button>`}
      </div></div>`;
    }).join('')}</div>
    <div class="card" style="display:flex;flex-direction:column;gap:10px"><div style="font-size:16px;font-weight:700">Novo usuário</div>
      <div class="row" style="align-items:flex-end"><label class="lbl">Usuário<input id="nNome" class="inp"></label>
        <label class="lbl">Senha<input id="nSenha" class="inp"></label><button class="btn b1" data-a="criarUser">Adicionar</button></div></div></div>`;
}

// ===================== ações =====================
const $ = id => document.getElementById(id);
const A = {
  fecharModal, acaoModal: () => { const f = acaoModal; fecharModal(); if (f) f(); },
  verSenhaLogin: () => { const n = $('lgNome').value, s = $('lgSenha').value, m = $('lgManter').checked; S.login.ver = !S.login.ver; render(); $('lgNome').value = n; $('lgSenha').value = s; $('lgManter').checked = m; },
  async entrar() {
    const nome = $('lgNome').value, senha = $('lgSenha').value, manter = $('lgManter').checked;
    if (S.offline) { S.login.erro = 'Sem internet. Para entrar é preciso estar conectado; um login já salvo neste aparelho continua funcionando sem internet.'; return render(); }
    try {
      const r = await api('apiLogin', nome, senha, manter);
      S.sess = { token: r.token, nome: r.nome, papel: r.papel, corMista: r.corMista, exp: r.exp, manter }; S.login.erro = '';
      guardarSessao(manter);
      await iniciarApp();
    } catch (e) { S.login.erro = e.message; render(); }
  },
  async observador() { S.obs = true; await iniciarApp(); },
  sair() {
    const n = lerFila().length;
    const fazer = () => { if (S.sess && !S.offline) chamar('apiLogout', [token()]).catch(() => {}); sairLocal(); };
    if (S.sess && n) return modal('Há alterações não enviadas', [`${n} alteração(ões) ainda não foram enviadas para a planilha. Se sair agora, elas serão perdidas.`], { acaoLabel: 'Sair mesmo assim', acao: fazer });
    fazer();
  },
  conflitoMinha() {
    const c = S.conflitos[0], op = c.op;
    if (op.tipo === 'excluir') {
      if (c.atual) enfileirar({ tipo: 'excluir', ano: op.ano, cat: op.cat, linha: c.linhaAtual, base: c.atual, forcar: true });
    } else if (c.atual) {
      enfileirar({ tipo: 'salvar', ano: op.ano, cat: op.cat, linha: c.linhaAtual, base: c.atual, novo: op.novo, forcar: true });
    } else {
      enfileirar({ tipo: 'salvar', ano: op.ano, cat: op.cat, linha: null, base: null, novo: op.novo });   // foi apagado: recria
    }
    proximoConflito();
  },
  conflitoPlanilha() { proximoConflito(); },
  async instalar() {
    if (pedidoInstalar) {                                  // Android (Chrome, Edge, Samsung Internet)
      const p = pedidoInstalar; pedidoInstalar = null;
      p.prompt();
      try { const r = await p.userChoice; if (r && r.outcome !== 'accepted') pedidoInstalar = p; } catch (e) {}
      return render();
    }
    const icoComp = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#174EA6" stroke-width="2" style="vertical-align:-3px" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M5 11v9h14v-9"/></svg>';
    if (EH_IOS) {                                          // iPhone/iPad: a Apple não permite instalar por botão
      return modal('Instalar no iPhone ou iPad', [
        'A Apple não deixa um site instalar o app sozinho. São só 3 toques:',
        `<b>1.</b> Toque em <b>Compartilhar</b> ${icoComp} (na barra do Safari, embaixo ou em cima).`,
        '<b>2.</b> Role as opções e toque em <b>Adicionar à Tela de Início</b>.',
        '<b>3.</b> Toque em <b>Adicionar</b>. O ícone do Bue Calendar aparece na tela de início.',
        '<span class="muted">Se não encontrar a opção, abra este endereço no Safari.</span>'], { botao: 'Entendi' });
    }
    modal('Instalar no Android', [                         // navegador não ofereceu a instalação automática
      'Este navegador não abriu a instalação automática. Faça assim:',
      '<b>1.</b> Toque no menu <b>⋮</b> do navegador (canto superior direito).',
      '<b>2.</b> Toque em <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.',
      '<b>3.</b> Confirme. O ícone do Bue Calendar aparece na tela inicial.',
      '<span class="muted">Se não aparecer a opção, abra este endereço no Google Chrome.</span>'], { botao: 'Entendi' });
  },
  ajuda() {
    modal('Instruções de uso', [
      '<b>Calendário:</b> toque num dia para abrir o cartão do dia, com os eventos. No cartão: <b>+</b> inclui um evento nessa data, o lápis edita ou duplica, <b>−</b> exclui e <b>×</b> fecha o cartão. Tudo vale também para as Listas. Use "Mês" no celular.',
      '<b>Listas:</b> toque no lápis de um item para editar datas e descrição, ou em "+ Novo". O lápis ao lado do título da lista muda o nome e a cor; "+ Nova lista" cria outra lista.',
      '<b>Engrenagem:</b> escolha a cor dos dias com mais de uma lista. Vale só para você.',
      '<b>Planejar próximo ano:</b> marque "Levar" e, se quiser, "Com datas". Eventos já existentes no ano seguinte não são copiados.',
      '<b>Agenda Google:</b> cada ano tem o seu botão de sincronizar, com prévia antes.',
      '<b>Observador:</b> vê apenas o calendário. <b>Usuários:</b> só o Admin gerencia.'], { botao: 'OK' });
  },
  async tab(v) {
    S.tab = v; S.edit = null; S.le = null; S.diaForm = null; render();
    try {
      if (v === 'plan' && S.anos.includes(S.ano + 1)) { await carregarAno(S.ano + 1); render(); }
      if (v === 'agenda') { S.agenda = null; render(); S.agenda = await api('apiPreviaAgenda', token()); render(); }
      if (v === 'users') { S.users = await api('apiUsuarios', token()); render(); }
    } catch (e) { erro(e); }
  },
  dia(v) { if (S.sel !== v) S.diaForm = null; S.sel = v; S.mes = PARSE(v).getMonth(); S.diaAberto = true; render(); },
  modo(v) { S.modo = v; render(); },
  mes(v) { S.mes = (S.mes + Number(v) + 12) % 12; render(); },
  abrirMes(v) { S.modo = 'mes'; S.mes = Number(v); render(); },
  async hoje() { S.sel = HOJE; S.mes = hoje.getMonth(); S.diaAberto = true; S.diaForm = null; if (S.anos.includes(S.anoAtual) && S.ano !== S.anoAtual) { S.ano = S.anoAtual; await carregarAno(S.ano); } render(); },
  novo(v) { S.edit = { cat: v, key: null }; render(); $('fDesc').focus(); },
  editar(v) { const [cat, key] = v.split('|'); S.edit = { cat, key }; render(); },
  cancelarItem() { S.edit = null; render(); },
  salvarItem() {
    const { cat, key } = S.edit;
    const novo = lerFormEvento('f'); if (!novo) return;
    S.edit = null;
    gravarEvento(S.ano, cat, key, novo);
  },
  excluirItem() {
    const { cat, key } = S.edit;
    confirmarExclusao(S.ano, cat, key, () => { S.edit = null; });
  },
  // ----- cartão do dia -----
  fecharDia() { S.diaAberto = false; S.diaForm = null; render(); },
  diaNovo() { S.diaForm = { modo: 'novo' }; render(); const d = $('dDesc'); if (d && d.focus) d.focus(); },
  diaEditar(v) { const [cat, key] = v.split('|'); S.diaForm = { modo: 'editar', cat, key }; render(); },
  diaCancelar() { S.diaForm = null; render(); },
  diaSalvar() {
    const f = S.diaForm, novo = lerFormEvento('d'); if (!novo) return;
    const ano = anoDoEvento(novo);
    if (f.modo === 'novo') {
      if (ano !== S.ano && !S.anos.includes(ano)) return avisoAnoInexistente(ano);
      const cat = $('dLista').value; S.ultimaLista = cat; S.diaForm = null;
      return gravarEvento(ano, cat, null, novo);             // vai para a aba do ano da data
    }
    if (ano !== S.ano) {                                     // mudar de ano = outra aba da planilha
      if (!S.anos.includes(ano)) return avisoAnoInexistente(ano);
      return modal('Evento em outro ano', [`Para levar este evento para ${ano}, toque em <b>Duplicar</b> e depois exclua o original.`], { botao: 'Entendi' });
    }
    S.diaForm = null;
    gravarEvento(S.ano, f.cat, f.key, novo);
  },
  diaDuplicar() {
    const f = S.diaForm, novo = lerFormEvento('d'); if (!novo) return;
    const ano = anoDoEvento(novo);
    if (ano !== S.ano && !S.anos.includes(ano)) return avisoAnoInexistente(ano);
    S.diaForm = null;
    gravarEvento(ano, f.cat, null, novo);                    // cópia: evento novo na mesma lista, na aba do ano da data
  },
  diaExcluir(v) { const [cat, key] = v.split('|'); confirmarExclusao(S.ano, cat, key, () => { S.diaForm = null; }); },
};

// ===================== gravar e excluir eventos (Listas e cartão do dia) =====================
const anoDoEvento = novo => novo.ini ? Number(novo.ini.slice(0, 4)) : S.ano;
function avisoAnoInexistente(ano) {
  if (ano === S.ano + 1) {
    return modal(`O ano ${ano} ainda não foi criado`, [`Para incluir eventos em ${ano}, use <b>Planejar próximo ano</b>: lá você cria ${ano} e leva os eventos que quiser.`],
      { acaoLabel: 'Ir para Planejar', acao: () => { S.diaForm = null; A.tab('plan'); } });
  }
  modal(`O ano ${ano} ainda não foi criado`, [`Crie os anos em sequência pela aba <b>Planejar próximo ano</b> e depois inclua o evento em ${ano}.`], { botao: 'Entendi' });
}
function lerFormEvento(p) {
  const ini = $(p + 'Ini').value, fim = $(p + 'Fim').value, desc = $(p + 'Desc').value.trim();
  if (!desc) { modal('Falta a descrição', ['Informe a descrição do evento.']); return null; }
  if (ini && fim && fim < ini) { modal('Datas inválidas', ['O fim não pode ser anterior ao início.']); return null; }
  return { ini: ini || fim, fim: fim || ini, desc };
}
function gravarEvento(ano, cat, key, novo) {
    const fila = lerFila();
    if (key === null) return enfileirar({ tipo: 'salvar', ano, cat, linha: null, base: null, novo });
    if (key[0] === 'q') {                                  // evento novo ainda não enviado
      const op = fila.find(o => o.qid === key.slice(1));
      if (op) { op.novo = novo; gravarFila(fila); render(); if (!S.offline) enviarFila(); }
      return;
    }
    const linha = Number(key);
    const pend = fila.find(o => o.tipo === 'salvar' && o.ano === ano && o.cat === cat && o.linha === linha && !o.forcar);
    if (pend) { pend.novo = novo; gravarFila(fila); render(); if (!S.offline) enviarFila(); return; }
    const real = S.dados[ano].listas[cat].find(x => x.linha === linha);
    enfileirar({ tipo: 'salvar', ano, cat, linha, base: { ini: real.ini, fim: real.fim, desc: real.desc }, novo });
}
function confirmarExclusao(ano, cat, key, depois) {
    const it = V(ano).listas[cat].find(x => (x.linha != null ? String(x.linha) : 'q' + x.qid) === key);
    const lista = (S.listas.find(l => l.id === cat) || {}).nome || '';
    modal('Excluir evento?', [`<b>${esc(it.desc)}</b> (${esc(fmtPer(it, ano))}) será removido da lista ${esc(lista)} e da planilha.`], { acaoLabel: 'Excluir', acao: () => {
      if (depois) depois();
      let fila = lerFila();
      if (key[0] === 'q') { gravarFila(fila.filter(o => o.qid !== key.slice(1))); return render(); }
      const linha = Number(key);
      fila = fila.filter(o => !(o.tipo === 'salvar' && o.ano === ano && o.cat === cat && o.linha === linha && !o.forcar));
      gravarFila(fila);
      const real = S.dados[ano].listas[cat].find(x => x.linha === linha);
      enfileirar({ tipo: 'excluir', ano, cat, linha, base: { ini: real.ini, fim: real.fim, desc: real.desc } });
    } });
}

Object.assign(A, {
  copiar() {
    const prox = S.ano + 1, sel = itensPlano().filter(p => p.s.levar && !p.existe);
    const dup = itensPlano().filter(p => p.s.levar && p.existe);
    if (!sel.length) return modal('Nada para copiar', ['Marque "Levar" nos eventos que deseja copiar.'].concat(dup.length ? ['Já existem em ' + prox + ':' + ul(dup.map(p => p.it.desc))] : []));
    const executar = async () => {
      try {
        const r = await api('apiCopiarParaProximo', token(), S.ano, sel.map(p => ({ cat: p.cat, linha: p.it.linha, desc: p.it.desc, comDatas: p.s.datas })));
        S.plano = {}; await carregarAnos(); await carregarAno(prox, true); render();
        modal('Copiar eventos para ' + prox, [
          r.criada ? `A aba ${prox} foi criada, com os feriados já atualizados.` : '',
          `<b>Copiados (${r.copiados.length}):</b>` + ul(r.copiados),
          r.jaExistiam.length ? `<b>Não copiados, já existe evento com a mesma descrição em ${prox}:</b>` + ul(r.jaExistiam) : '',
          r.semEspaco.length ? '<b>Sem linha livre no bloco de destino:</b>' + ul(r.semEspaco) : ''].filter(Boolean));
      } catch (e) { erro(e); }
    };
    if (!S.anos.includes(prox)) return modal('Não existe aba para ' + prox, [`Deseja criar a aba ${prox} agora, com os feriados já atualizados, e copiar ${sel.length} evento(s)?`], { acaoLabel: 'Criar e copiar', acao: executar });
    executar();
  },
  feriados() {
    const prox = S.ano + 1;
    modal('Transferir feriados para ' + prox + '?', ['Os feriados de data fixa mantêm dia e mês. Carnaval, Paixão de Cristo e Corpus Christi são recalculados. Os que já existem não são duplicados.'],
      { acaoLabel: 'Transferir', acao: async () => {
        try {
          const r = await api('apiTransferirFeriados', token(), S.ano);
          await carregarAnos(); await carregarAno(prox, true); render();
          modal('Feriados para ' + prox, [r.criada ? `A aba ${prox} foi criada.` : '', `<b>Copiados (${r.copiados.length}):</b>` + ul(r.copiados),
            r.ignorados.length ? '<b>Já existiam (não duplicados):</b>' + ul(r.ignorados) : ''].filter(Boolean));
        } catch (e) { erro(e); }
      } });
  },
  criarProximo() {
    const prox = S.ano + 1;
    if (S.anos.includes(prox)) return modal('Aba ' + prox + ' já existe', ['Nada foi alterado.']);
    modal('Criar aba ' + prox + '?', [`Será criada com as listas vazias, a grade de ${prox} e os feriados já atualizados.`], { acaoLabel: 'Criar', acao: async () => {
      try { await api('apiCriarProximo', token(), S.ano); await carregarAnos(); render(); modal('Aba ' + prox + ' criada', ['Selecione ' + prox + ' no campo Ano para ver.']); } catch (e) { erro(e); }
    } });
  },
  async recarregarAgenda() { S.agenda = null; render(); try { S.agenda = await api('apiPreviaAgenda', token()); render(); } catch (e) { erro(e); } },
  sinc(v) {
    const g = S.agenda.anos.find(x => x.ano === Number(v));
    modal('Sincronizar ' + v + '?', [`Serão adicionados ${g.add.length} e removidos ${g.rem.length} evento(s) de ${v} na Agenda Google.`, 'Nenhum outro ano será alterado.'],
      { acaoLabel: 'Sincronizar', acao: async () => {
        try {
          const r = await api('apiSincronizar', token(), Number(v));
          modal('Agenda de ' + v + ' sincronizada', [`Adicionados: ${r.adicionados} · Removidos: ${r.removidos}`, r.agendas.length ? 'Agendas:' + ul(r.agendas) : '', r.fora.length ? 'Não enviados:' + ul(r.fora) : ''].filter(Boolean));
          A.recarregarAgenda();
        } catch (e) { erro(e); }
      } });
  },
  // ----- listas (título e cor) -----
  novaLista() { S.le = { id: 'novo', nome: '', h: Math.floor(Math.random() * 360) }; render(); $('lNome').focus(); },
  editarLista(v) { const l = S.listas.find(x => x.id === v); S.le = { id: v, nome: l.nome, h: l.h }; render(); },
  cancelarLista() { S.le = null; render(); },
  async salvarLista() {
    const nome = $('lNome').value.trim(), h = Number($('lH').value);
    if (!nome) return modal('Falta o título', ['Dê um nome para a lista.']);
    try {
      S.listas = await api('apiSalvarLista', token(), S.le.id === 'novo' ? null : S.le.id, nome, h);
      S.le = null; S.agenda = null; for (const a of Object.keys(S.dados)) { if (Number(a) !== S.ano) delete S.dados[a]; } await carregarAno(S.ano, true); render();
    } catch (e) { erro(e); }
  },
  excluirLista() {
    const l = S.listas.find(x => x.id === S.le.id);
    modal('Excluir a lista "' + l.nome + '"?', ['Todos os itens desta lista, <b>em todos os anos</b>, serão apagados da planilha.',
      'Na próxima sincronização, a agenda desta lista será <b>excluída do Google</b>, com todos os seus eventos.'],
      { acaoLabel: 'Excluir lista', acao: async () => {
        try { S.listas = await api('apiExcluirLista', token(), l.id); S.le = null; S.agenda = null; for (const a of Object.keys(S.dados)) { if (Number(a) !== S.ano) delete S.dados[a]; } await carregarAno(S.ano, true); render(); }
        catch (e) { erro(e); }
      } });
  },
  aplicarAgendas() {
    const pend = S.agenda.agendas.filter(a => a.tipo !== 'ok');
    modal('Aplicar mudanças nas agendas?', [ul(pend.map(a => a.nome + ': ' + a.status.replace('Pendente: ', '')))], { acaoLabel: 'Aplicar', acao: async () => {
      try { const rel = await api('apiAplicarAgendas', token()); modal('Agendas atualizadas', [rel.length ? ul(rel) : 'Nada a mudar.']); A.recarregarAgenda(); }
      catch (e) { erro(e); }
    } });
  },
  // ----- configurações (cor dos dias com mais de uma lista, só deste usuário) -----
  config() {
    const h = S.sess.corMista != null ? S.sess.corMista : S.corMistaPadrao, hex = HEX(h);
    acaoModal = null;
    document.getElementById('modal').innerHTML = `<div class="overlay"><div class="modal" role="dialog" aria-modal="true">
      <div class="h2">Configurações</div>
      <div style="font-size:14px;font-weight:600">Cor dos dias com mais de uma lista</div>
      <div class="muted">Vale só para o que você (${esc(S.sess.nome)}) vê no app. Não muda a visualização dos outros usuários, a planilha nem as agendas do Google.</div>
      <input id="cH" class="hue" type="range" min="0" max="359" step="1" value="${h}" data-i="hueConfig" aria-label="Cor dos dias com mais de uma lista">
      <div class="row" style="gap:10px"><span id="cSw" class="sw" style="width:44px;height:44px;border-radius:8px;background:${hex};color:${FG(hex)};display:flex;align-items:center;justify-content:center;font-weight:700">24</span>
        <span id="cHex" class="mono">${hex}</span></div>
      <div class="row" style="justify-content:flex-end;margin-top:6px"><button class="btn b2" data-a="fecharModal">Cancelar</button><button class="btn b1" data-a="salvarConfig">Salvar</button></div>
    </div></div>`;
  },
  salvarConfig() {
    const h = Number($('cH').value);
    S.sess.corMista = h; guardarSessao(); fecharModal();
    enfileirar({ tipo: 'pref', h });
  },
  verSenhas() { S.verSenhas = !S.verSenhas; render(); },
  editarUser(v) { S.uEdit = v; render(); },
  cancelarUser() { S.uEdit = null; render(); },
  async salvarUser() {
    try { S.users = await api('apiSalvarUsuario', token(), S.uEdit, $('uNome').value, $('uSenha').value); S.uEdit = null; render(); } catch (e) { erro(e); }
  },
  excluirUser(v) {
    modal('Excluir ' + v + '?', ['Este usuário não poderá mais entrar no app.'], { acaoLabel: 'Excluir', acao: async () => {
      try { S.users = await api('apiExcluirUsuario', token(), v); render(); } catch (e) { erro(e); }
    } });
  },
  async criarUser() {
    const nome = $('nNome').value, senha = $('nSenha').value;
    try { S.users = await api('apiSalvarUsuario', token(), null, nome, senha); render(); modal('Usuário criado', [esc(nome.trim()) + ' já pode entrar com a senha definida.']); } catch (e) { erro(e); }
  },
});

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled) return;
  const f = A[b.dataset.a];
  if (f) f(b.dataset.v);
});
document.addEventListener('change', async e => {
  const c = e.target.dataset && e.target.dataset.c;
  if (c === 'ano') {
    S.ano = Number(e.target.value); S.edit = null; S.plano = {};
    S.sel = S.ano === S.anoAtual ? HOJE : ISO(S.ano, S.mes + 1, 1);
    try { await carregarAno(S.ano); if (S.tab === 'plan' && S.anos.includes(S.ano + 1)) await carregarAno(S.ano + 1); } catch (er) { erro(er); }
    render();
  } else if (c === 'levar' || c === 'datas') {
    const k = e.target.dataset.v, s = Object.assign({ levar: false, datas: true }, S.plano[k]);
    s[c] = e.target.checked; S.plano[k] = s; render();
  }
});
document.addEventListener('input', e => {
  const i = e.target.dataset && e.target.dataset.i;
  if (i !== 'hueLista' && i !== 'hueConfig') return;
  const hex = HEX(Number(e.target.value)), pre = i === 'hueLista' ? 'l' : 'c';
  $(pre + 'Sw').style.background = hex; $(pre + 'Sw').style.color = FG(hex); $(pre + 'Hex').textContent = hex;
  if (i === 'hueLista') S.le.h = Number(e.target.value);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.target.id === 'lgSenha' || e.target.id === 'lgNome')) A.entrar();
});

// ===================== início =====================
async function iniciarApp() {
  try { await carregarAnos(); await carregarAno(S.ano); } catch (e) { erro(e); }
  render();
  enviarFila();
}
(async () => {
  const cache = LS.get('bue_cache', null);
  if (cache && cache.inicio) { aplicarInicio(cache.inicio); S.dados = cache.dados || {}; S.quando = cache.quando || null; }
  const ss = lerSessao();
  if (ss) S.sess = ss;
  render();                                   // abre na hora com o que está guardado
  try {
    aplicarInicio(await chamar('apiInicio', []));
    if (S.sess) {
      const s = await chamar('apiSessao', [S.sess.token]);
      if (!s) { sairLocal(); return modal('Sessão expirada', ['Entre novamente.']); }
      Object.assign(S.sess, { nome: s.nome, papel: s.papel, corMista: lerFila().some(o => o.tipo === 'pref') ? S.sess.corMista : s.corMista });
      guardarSessao();
      await carregarAno(S.ano, true);
      enviarFila();
    }
    salvarCache();
  } catch (e) {
    // Apps Script ainda na versão anterior: usa o app antigo até a atualização
    if (e.servidorAntigo || (!cache && navigator.onLine)) { location.replace('legado.html'); return; }
    S.offline = true; S.avisarEnvio = true; agendarTentativa();
  }
  render();
})();
