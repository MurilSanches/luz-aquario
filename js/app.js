import { conectarBluetooth, transporteDemo } from './transporte.js';
import { Lampada } from './lampada.js';
import { Controle } from './controle.js';
import {
  HORAS_LIMITE, nivelNaHora, gerarDia, validar, horasDeLuz, fatorAclimatacao,
} from './curva.js';
import { lerEstado } from './protocolo.js';

const $ = (s) => document.querySelector(s);
const demo = new URLSearchParams(location.search).has('demo');
const CORES = { Branco: '#f2f6ff', Azul: '#4aa3ff', Rosa: '#ff7fc4', Vermelho: '#ff5a52', Verde: '#4ddc7c' };
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

// Canais na ordem do protocolo (W, B, G, R).
const PADRAO = {
  nomes: ['Branco', 'Azul', 'Rosa', 'Vermelho'],
  rampa: true,
  duracao: 60,
  ultimoManual: [30, 20, 20, 20],
  meusPresets: [],
  presets: [
    { nome: 'Plantado', niveis: [70, 40, 60, 60] },
    { nome: 'Realce de cores', niveis: [40, 30, 80, 70] },
    { nome: 'Suave', niveis: [30, 20, 25, 25] },
    { nome: 'Luar', niveis: [0, 6, 0, 0] },
  ],
  aclimatacao: null,
  backup: null,
  base: null,
  temporario: null,
};

const FIXOS = PADRAO.presets;

// A demo guarda em outra chave para nao misturar com a lampada de verdade.
const CHAVE = demo ? 'luz-aquario-demo' : 'luz-aquario';
const config = { ...structuredClone(PADRAO), ...JSON.parse(localStorage.getItem(CHAVE) ?? '{}') };
const guardar = () => localStorage.setItem(CHAVE, JSON.stringify(config));
// Versao anterior guardava a agenda dentro da aclimatacao.
if (!config.meusPresets.length) {
  config.meusPresets = config.presets.filter((p) => !FIXOS.some((f) => f.nome === p.nome));
}
config.presets = FIXOS;
const todosPresets = () => [...FIXOS, ...config.meusPresets];
if (config.aclimatacao?.base) config.base ??= { agenda: config.aclimatacao.base, semana: Array(7).fill(true) };

let lampada = null;
let controle = null;
let transporte = null;
let rascunho = null; // agenda em edicao
let diasRascunho = null;
let ocupado = 0;
let trava = null;
let arrastando = false;

function el(tag, props = {}, ...filhos) {
  const no = document.createElement(tag);
  Object.assign(no, props);
  no.append(...filhos);
  return no;
}
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const minutos = (texto) => (texto ? Number(texto.slice(0, 2)) * 60 + Number(texto.slice(3, 5)) : null);
const status = (texto) => { $('#status').textContent = texto; };

const registrar = (linha) => console.debug(linha);

// Tela acesa enquanto uma rampa roda (se o navegador permitir).
async function manterAcesa(ligar) {
  try {
    if (ligar && !trava) trava = await navigator.wakeLock?.request('screen');
    if (!ligar && trava) { await trava.release(); trava = null; }
  } catch { trava = null; }
}

async function executar(texto, tarefa) {
  ocupado++;
  status(texto);
  manterAcesa(true);
  try {
    const ok = (await tarefa()) !== false;
    if (!ok) registrar('operação interrompida');
    return ok;
  } catch (erro) {
    registrar(`ERRO ${erro.message}`);
    alert(`Não deu certo: ${erro.message}`);
    return false;
  } finally {
    ocupado--;
    if (!ocupado) {
      manterAcesa(false);
      if (lampada) status(`Conectado: ${transporte.nome}`);
    }
    desenharAgora();
  }
}

// ---------- conexao ----------

async function conectar() {
  $('#conectar').disabled = true;
  status('Procurando…');
  try {
    transporte = demo ? transporteDemo() : await conectarBluetooth(desconectou);
    status('Lendo a lâmpada…');
    const nova = new Lampada(transporte, { log: registrar });
    await nova.iniciar();
    lampada = nova;
    controle = new Controle(lampada, {
      memoria: config, guardar, duracao: () => config.duracao, comRampa: () => config.rampa, aoMudar: desenharAgora,
    });
    if (!config.backup && lampada.agendaCompleta) {
      config.backup = { registros: lampada.registros, semana: lampada.semana, data: new Date().toISOString() };
      guardar();
    }
    $('#tela-conectar').hidden = true;
    $('#app').hidden = false;
    status(`Conectado: ${transporte.nome}`);
    await executar('Conferindo a agenda…', () => controle.sincronizar());
    carregarRascunho();
    desenharTudo();
    if (!lampada.agendaCompleta) alert('Não consegui ler a agenda inteira. Desconecte e conecte de novo.');
  } catch (erro) {
    registrar(`ERRO ${erro.message}`);
    status('Desconectado');
    if (erro.name !== 'NotFoundError') alert(erro.message);
  } finally {
    $('#conectar').disabled = false;
  }
}

function desconectou() {
  controle?.cancelar();
  lampada = null;
  controle = null;
  $('#app').hidden = true;
  $('#aviso').hidden = true;
  $('#tela-conectar').hidden = false;
  status('Desconectado');
}

// ---------- aba Agora ----------

function desenharRampa() {
  $('#rampa').checked = config.rampa;
  $('#linha-duracao').hidden = !config.rampa;
  $('#dica-cores').textContent = config.rampa
    ? 'Solte o controle e a luz vai até lá aos poucos.'
    : 'Rampa desligada: a luz muda na hora.';
}

function criarCanais() {
  $('#canais').replaceChildren(...config.nomes.map((nome, i) => {
    const barra = el('input', { type: 'range', min: 0, max: 100, value: 0 });
    const valor = el('span', { textContent: '0%' });
    barra.dataset.canal = i;
    barra.style.setProperty('--cor', CORES[nome]);
    barra.oninput = () => { arrastando = true; valor.textContent = `${barra.value}%`; };
    barra.onpointercancel = () => { arrastando = false; };
    barra.onchange = () => {
      arrastando = false;
      if (!controle) return;
      // So o canal mexido muda; os outros mantem o destino, mesmo no meio de uma rampa.
      const alvo = controle.alvo();
      alvo[i] = Number(barra.value);
      config.ultimoManual = alvo;
      guardar();
      executar('Ajustando…', () => controle.irPara(alvo));
    };
    return el('div', { className: 'canal' }, el('div', {}, el('span', { textContent: nome }), valor), barra);
  }));
}

function desenharAgora() {
  if (!lampada || !controle) return;
  const { ligada, auto } = lampada.estado;
  const alvo = controle.alvo();
  const atual = controle.atual();
  const t = config.temporario;
  const andando = controle.emRampa();
  $('#energia').textContent = (alvo.some((v) => v > 0) ? 'Desligar' : 'Ligar') + (config.rampa ? ' (com rampa)' : '');
  desenharRampa();
  if (!arrastando) {
    $('#canais').querySelectorAll('.canal').forEach((linha, i) => {
      linha.querySelector('input').value = atual[i];
      linha.querySelector('span:last-child').textContent = atual[i] === alvo[i] ? `${atual[i]}%` : `${atual[i]}% (indo para ${alvo[i]}%)`;
    });
  }
  $('#parar').hidden = !(andando || (ocupado && config.rampa));
  $('#situacao').textContent = andando
    ? `A lâmpada está mudando sozinha e termina às ${hhmm(t.fim)}. Pode fechar.`
    : '';
  const manual = !ligada || !auto;
  $('#aviso').hidden = ocupado > 0 || !(manual || t?.alvo);
  $('#aviso-texto').textContent = manual
    ? 'A agenda está parada.'
    : 'Ajuste seu gravado na lâmpada. A agenda normal volta quando você tocar aqui ou abrir o app outro dia.';
}

function amostra(niveis) {
  return el('div', { className: 'amostra' }, ...config.nomes.map((nome, c) => {
    const bola = el('i');
    bola.style.background = CORES[nome];
    bola.style.opacity = String(niveis[c] ? 0.35 + (niveis[c] / 100) * 0.65 : 0.12);
    return el('span', {}, bola, `${nome} ${niveis[c]}%`);
  }));
}

function barrasDeCor(niveis, aoMudar = () => {}) {
  return config.nomes.map((nome, c) => {
    const valor = el('span', { textContent: `${niveis[c]}%` });
    const barra = el('input', { type: 'range', min: 0, max: 100, value: niveis[c] });
    barra.style.setProperty('--cor', CORES[nome]);
    barra.oninput = () => {
      niveis[c] = Number(barra.value);
      valor.textContent = `${barra.value}%`;
      aoMudar();
    };
    return el('div', { className: 'canal' }, el('div', {}, el('span', { textContent: nome }), valor), barra);
  });
}

let editando = null; // indice em meusPresets

function editorDePreset(i) {
  const original = config.meusPresets[i];
  const nome = el('input', { type: 'text', value: original.nome, maxLength: 30 });
  const niveis = [...original.niveis];
  const salvar = el('button', { textContent: 'Salvar' });
  salvar.onclick = () => {
    config.meusPresets[i] = { nome: nome.value.trim() || original.nome, niveis };
    editando = null;
    guardar();
    desenharPresets();
  };
  const cancelar = el('button', { textContent: 'Cancelar' });
  cancelar.onclick = () => { editando = null; desenharPresets(); };
  return el('div', { className: 'preset' },
    el('label', { className: 'linha' }, 'Nome ', nome),
    ...barrasDeCor(niveis),
    el('div', { className: 'acoes' }, salvar, cancelar));
}

function cartaoDePreset(preset, i) {
  const usar = el('button', { textContent: preset.nome, className: 'usar' });
  usar.onclick = () => {
    if (!controle) return;
    config.ultimoManual = preset.niveis;
    guardar();
    executar(`Indo para ${preset.nome}…`, () => controle.irPara(preset.niveis));
  };
  const cartao = el('div', { className: 'preset' }, usar, amostra(preset.niveis));
  const meu = i - FIXOS.length;
  if (meu >= 0) {
    const editar = el('button', { textContent: 'Editar' });
    editar.onclick = () => { editando = meu; desenharPresets(); };
    const excluir = el('button', { textContent: 'Excluir' });
    excluir.onclick = () => {
      if (!confirm(`Excluir o preset "${preset.nome}"?`)) return;
      config.meusPresets.splice(meu, 1);
      editando = null;
      guardar();
      desenharPresets();
    };
    cartao.append(el('div', { className: 'acoes' }, editar, excluir));
  }
  return cartao;
}

function desenharPresets() {
  $('#presets').replaceChildren(...todosPresets().map((preset, i) => (
    editando !== null && i === FIXOS.length + editando ? editorDePreset(editando) : cartaoDePreset(preset, i)
  )));
  const escolhido = $('#g-preset').value;
  $('#g-preset').replaceChildren(...todosPresets().map((p, i) => el('option', { value: i, textContent: p.nome })));
  if (escolhido && Number(escolhido) < todosPresets().length) $('#g-preset').value = escolhido;
}

// ---------- aba Horarios ----------

function carregarRascunho() {
  rascunho = structuredClone(config.base?.agenda ?? { amanhecer: null, anoitecer: null, pontos: [] });
  diasRascunho = [...(config.base?.semana ?? Array(7).fill(true))];
  if (rascunho.amanhecer != null) $('#g-amanhecer').value = hhmm(rascunho.amanhecer);
  if (rascunho.anoitecer != null) $('#g-anoitecer').value = hhmm(rascunho.anoitecer);
}

const X = (m) => 10 + (m / 1440) * 340;
const Y = (v) => 150 - v * 1.4;

function svg(tag, atributos, texto) {
  const no = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(atributos)) no.setAttribute(k, v);
  if (texto) no.textContent = texto;
  return no;
}

function desenharGrafico() {
  const itens = [];
  for (let h = 0; h <= 24; h += 6) {
    itens.push(svg('line', { x1: X(h * 60), x2: X(h * 60), y1: 10, y2: 150, stroke: '#1d3f4f' }));
    itens.push(svg('text', { x: X(h * 60), y: 176, fill: '#8fb0b5', 'font-size': 10, 'text-anchor': 'middle' }, `${h}h`));
  }
  const { amanhecer, anoitecer, pontos } = rascunho;
  const eixo = [0, amanhecer, ...pontos.map((p) => p.minuto), anoitecer, 1439].filter((m) => m != null).sort((a, b) => a - b);
  config.nomes.forEach((nome, c) => {
    const linha = eixo.map((m) => `${X(m)},${Y(nivelNaHora(rascunho, m)?.[c] ?? 0)}`).join(' ');
    itens.push(svg('polyline', { points: linha, fill: 'none', stroke: CORES[nome], 'stroke-width': 2, opacity: 0.9 }));
  });
  const agora = new Date();
  const x = X(agora.getHours() * 60 + agora.getMinutes());
  itens.push(svg('line', { x1: x, x2: x, y1: 10, y2: 150, stroke: '#38d6c4', 'stroke-dasharray': '3 3' }));

  const bolinhas = [
    ['amanhecer', amanhecer, 'S'],
    ...pontos.map((p, i) => [i, p.minuto, String(i + 1)]),
    ['anoitecer', anoitecer, 'P'],
  ];
  for (const [id, m, rotulo] of bolinhas) {
    if (m == null) continue;
    const g = svg('g', { 'data-id': id });
    g.append(
      svg('circle', { cx: X(m), cy: 158, r: 8, fill: typeof id === 'number' ? '#38d6c4' : '#ffc857' }),
      svg('text', { x: X(m), y: 161.5, 'font-size': 10, 'text-anchor': 'middle', fill: '#042421' }, rotulo),
    );
    itens.push(g);
  }
  $('#grafico').replaceChildren(...itens);

  const horas = horasDeLuz(rascunho);
  $('#resumo').textContent = `Luz por dia: ${horas.toFixed(1).replace('.', ',')} h`
    + (horas > HORAS_LIMITE ? `. Acima de ${HORAS_LIMITE} h costuma favorecer alga.` : '');
  $('#erro-agenda').textContent = validar(rascunho) ?? '';
}

function arrastar() {
  const grafico = $('#grafico');
  let id = null;
  grafico.onpointerdown = (e) => {
    const alvo = e.target.closest('g[data-id]');
    if (!alvo) return;
    id = alvo.dataset.id;
    grafico.setPointerCapture(e.pointerId);
  };
  grafico.onpointermove = (e) => {
    if (id === null) return;
    const caixa = grafico.getBoundingClientRect();
    const x = ((e.clientX - caixa.left) / caixa.width) * 360;
    const m = Math.max(0, Math.min(1435, Math.round(((x - 10) / 340) * 288) * 5));
    if (id === 'amanhecer' || id === 'anoitecer') rascunho[id] = m;
    else rascunho.pontos[Number(id)].minuto = m;
    desenharGrafico();
  };
  grafico.onpointerup = grafico.onpointercancel = () => {
    if (id === null) return;
    id = null;
    desenharEditor();
  };
}

function desenharEditor() {
  rascunho.pontos.sort((a, b) => a.minuto - b.minuto);
  $('#amanhecer').value = rascunho.amanhecer == null ? '' : hhmm(rascunho.amanhecer);
  $('#anoitecer').value = rascunho.anoitecer == null ? '' : hhmm(rascunho.anoitecer);
  const abertos = new Set([...document.querySelectorAll('.ponto[open]')].map((d) => d.dataset.i));
  $('#pontos').replaceChildren(...rascunho.pontos.map((ponto, i) => {
    const titulo = () => `${i + 1}. ${hhmm(ponto.minuto)}: ${ponto.niveis.join(' / ')}`;
    const resumo = el('summary', { textContent: titulo() });
    const hora = el('input', { type: 'time', value: hhmm(ponto.minuto) });
    hora.onchange = () => { if (hora.value) { ponto.minuto = minutos(hora.value); desenharEditor(); } };
    const barras = config.nomes.map((nome, c) => {
      const valor = el('span', { textContent: `${ponto.niveis[c]}%` });
      const barra = el('input', { type: 'range', min: 0, max: 100, value: ponto.niveis[c] });
      barra.style.setProperty('--cor', CORES[nome]);
      barra.oninput = () => {
        ponto.niveis[c] = Number(barra.value);
        valor.textContent = `${barra.value}%`;
        resumo.textContent = titulo();
        desenharGrafico();
      };
      return el('div', { className: 'canal' }, el('div', {}, el('span', { textContent: nome }), valor), barra);
    });
    const remover = el('button', { textContent: 'Remover ponto', className: 'secundario' });
    remover.onclick = () => { rascunho.pontos.splice(i, 1); desenharEditor(); };
    const caixa = el('details', { className: 'ponto' }, resumo, el('label', { className: 'linha' }, 'Horário ', hora), ...barras, remover);
    caixa.dataset.i = String(i);
    caixa.open = abertos.has(String(i));
    return caixa;
  }));
  $('#novo-ponto').disabled = rascunho.pontos.length >= 8;
  $('#dias').replaceChildren(...DIAS.map((nome, i) => {
    const botao = el('button', { textContent: nome, className: diasRascunho[i] ? 'ativo' : '' });
    botao.onclick = () => { diasRascunho[i] = !diasRascunho[i]; desenharEditor(); };
    return botao;
  }));
  desenharGrafico();
}

function montarDia() {
  try {
    rascunho = gerarDia({
      amanhecer: minutos($('#g-amanhecer').value),
      anoitecer: minutos($('#g-anoitecer').value),
      rampa: Number($('#g-rampa').value),
      niveis: todosPresets()[Number($('#g-preset').value)]?.niveis ?? config.ultimoManual,
      siesta: $('#g-siesta').checked
        ? { inicio: minutos($('#g-s-inicio').value), fim: minutos($('#g-s-fim').value) }
        : null,
    });
    desenharEditor();
  } catch (erro) {
    alert(erro.message);
  }
}

async function gravar() {
  const problema = validar(rascunho);
  if (problema) return alert(problema);
  if (!diasRascunho.some(Boolean)) return alert('Marque pelo menos um dia da semana.');
  if (!confirm('Gravar esta agenda na lâmpada?')) return;
  const agenda = structuredClone(rascunho);
  if (await executar('Gravando agenda…', () => controle.salvarAgenda(agenda, diasRascunho))) alert('Agenda gravada.');
}

// ---------- extras ----------

function desenharAclimatacao() {
  const ac = config.aclimatacao;
  $('#ac-botao').textContent = ac ? 'Encerrar aclimatação' : 'Começar aclimatação';
  $('#ac-estado').textContent = ac
    ? `Em andamento: hoje a ${Math.round(fatorAclimatacao(ac, new Date()) * 100)}% da agenda normal.`
    : '';
}

async function alternarAclimatacao() {
  if (config.aclimatacao) {
    if (!confirm('Voltar a agenda para 100% agora?')) return;
    config.aclimatacao = null;
  } else {
    if (!config.base || validar(config.base.agenda)) return alert('Grave uma agenda completa antes (aba Horários).');
    const novo = { inicio: new Date().toISOString(), de: Number($('#ac-de').value), dias: Number($('#ac-dias').value) };
    if (!(novo.de >= 10 && novo.de <= 90 && novo.dias >= 3)) return alert('Use de 10 a 90% e pelo menos 3 dias.');
    config.aclimatacao = novo;
  }
  guardar();
  await executar('Gravando agenda…', () => controle.voltarAgenda());
  desenharAclimatacao();
}

function desenharTudo() {
  criarCanais();
  desenharPresets();
  desenharAclimatacao();
  desenharEditor();
  desenharAgora();
}

// ---------- eventos ----------

$('#conectar').onclick = conectar;
$('#energia').onclick = () => (controle.alvo().some((v) => v > 0)
  ? executar('Desligando…', () => controle.desligar())
  : executar('Ligando…', () => controle.ligar(config.ultimoManual)));
$('#parar').onclick = () => executar('Parando…', () => controle.parar());
$('#aviso-voltar').onclick = () => executar('Voltando para a agenda…', () => controle.voltarAgenda());

// Trocar a rampa vale na hora, inclusive para a mudanca que ja esta em andamento.
function aplicarRampa() {
  guardar();
  desenharRampa();
  if (controle) executar('Aplicando…', () => controle.refazer());
}
desenharRampa();
$('#rampa').onchange = (e) => { config.rampa = e.target.checked; aplicarRampa(); };
$('#duracao').value = String(config.duracao);
$('#duracao').onchange = (e) => { config.duracao = Number(e.target.value); aplicarRampa(); };
$('#salvar-preset').onclick = () => {
  const nome = prompt('Nome do preset:')?.trim();
  if (!nome) return;
  config.meusPresets.push({ nome, niveis: controle.atual() });
  guardar();
  desenharPresets();
};

$('#gerar').onclick = montarDia;
$('#g-siesta').onchange = (e) => { $('#g-siesta-horas').hidden = !e.target.checked; };
for (const campo of ['amanhecer', 'anoitecer']) {
  $(`#${campo}`).onchange = (e) => { rascunho[campo] = minutos(e.target.value); desenharEditor(); };
}
$('#novo-ponto').onclick = () => {
  const inicio = rascunho.amanhecer ?? 600;
  const fim = rascunho.anoitecer ?? 1080;
  let m = Math.round((inicio + fim) / 2);
  while (rascunho.pontos.some((p) => p.minuto === m)) m += 5;
  rascunho.pontos.push({ minuto: m, niveis: [...config.ultimoManual] });
  desenharEditor();
};
$('#gravar').onclick = gravar;
$('#descartar').onclick = () => { carregarRascunho(); desenharEditor(); };

$('#foto').onclick = () => {
  if (confirm('Subir para 100% por 10 minutos?')) executar('Modo foto…', () => controle.foto(10));
};
$('#ac-botao').onclick = alternarAclimatacao;

$('#restaurar').onclick = async () => {
  const b = config.backup;
  if (!b) return alert('Ainda não há cópia.');
  if (!confirm(`Regravar a agenda que estava na lâmpada em ${new Date(b.data).toLocaleString('pt-BR')}?`)) return;
  await executar('Restaurando…', () => controle.restaurar(b.registros, b.semana ?? Array(7).fill(true)));
  carregarRascunho();
  desenharEditor();
  desenharAclimatacao();
};

for (const botao of document.querySelectorAll('nav button')) {
  botao.onclick = () => {
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('ativo', b === botao));
    document.querySelectorAll('section[data-aba]').forEach((s) => { s.hidden = s.dataset.aba !== botao.dataset.ir; });
    scrollTo(0, 0);
  };
}

arrastar();
setInterval(desenharAgora, 1000);

// O que a propria lampada diz que esta fazendo (nao ha sensor de luz): so leitura.
let lendo = false;
async function lerMedido() {
  if (!lampada || ocupado || lendo || document.hidden) return;
  lendo = true;
  try {
    const { niveis } = lerEstado(await lampada.ler('estado'));
    $('#medido').textContent = `A lâmpada informa: ${config.nomes.map((n, i) => `${n} ${niveis[i]}%`).join(' · ')}`;
  } catch (erro) {
    registrar(`ERRO ${erro.message}`);
    $('#medido').textContent = 'Não consegui ler a lâmpada.';
  } finally {
    lendo = false;
  }
}
setInterval(lerMedido, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) desenharAgora(); });
addEventListener('beforeunload', (e) => { if (ocupado) e.preventDefault(); });
if (demo) status('Modo demonstração');
