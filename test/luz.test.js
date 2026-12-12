import test from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../js/protocolo.js';
import { deRegistros, paraRegistros, nivelNaHora, compor, gerarDia, validar, horasDeLuz, fatorAclimatacao } from '../js/curva.js';
import { Lampada } from '../js/lampada.js';
import { Controle } from '../js/controle.js';
import { transporteDemo } from '../js/transporte.js';

const bytes = (hex) => Uint8Array.from(hex.replace(/\s/g, '').match(/../g), (h) => parseInt(h, 16));

// Bytes reais lidos da lampada TO-L-D672 pelo nRF Connect.
test('le o estado capturado da lampada', () => {
  const e = p.lerEstado(bytes('0600 0101 0006 0000 1A1E 1E1E 0808 0808'));
  assert.deepEqual(e, { ligada: true, auto: true, extra: 0, niveis: [26, 30, 30, 30] });
});

test('le o anoitecer capturado (21:00)', () => {
  const r = p.lerAlarme(bytes('091E 2100 0000 0000'));
  assert.deepEqual(r, { slot: 9, ativo: true, minuto: 21 * 60, niveis: [0, 0, 0, 0] });
});

test('comandos cabem em 20 bytes e tem o formato esperado', () => {
  assert.equal(p.cmdNiveis([0, 5, 100, 250]), 'rtvall00000005100100');
  assert.equal(p.cmdModo({ ligada: true, auto: false }), 'app_pwm_on01' + '00' + '00');
  assert.equal(p.cmdPonto({ slot: 2, ativo: true, minuto: 615, niveis: [10, 20, 30, 100] }), 'w_a_d23010150a141e64');
  assert.equal(p.cmdPonto({ slot: 9, ativo: true, minuto: 1260, niveis: [9, 9, 9, 9] }), 'w_a_d930210000000000');
  assert.equal(p.cmdSemana([1, 0, 1, 0, 1, 0, 1].map(Boolean)), 'app_week_data1010101');
  const relogio = p.cmdRelogio(new Date(2026, 11, 12, 18, 5, 7));
  assert.equal(relogio, 'RTCSET26120' + '6' + '12180509');
  assert.equal(relogio.length, 20);
});

const dia = () => gerarDia({ amanhecer: 600, anoitecer: 1080, rampa: 60, niveis: [80, 40, 20, 0] });

test('gera dia com rampa e calcula a curva', () => {
  const a = dia();
  assert.equal(validar(a), null);
  assert.deepEqual(nivelNaHora(a, 599), [0, 0, 0, 0]);
  assert.deepEqual(nivelNaHora(a, 630), [40, 20, 10, 0]);
  assert.deepEqual(nivelNaHora(a, 800), [80, 40, 20, 0]);
  assert.deepEqual(nivelNaHora(a, 1050), [40, 20, 10, 0]);
  assert.equal(horasDeLuz(a), 8);
  assert.deepEqual(deRegistros(paraRegistros(a)), a);
});

test('siesta apaga no meio e desconta das horas de luz', () => {
  const a = gerarDia({ amanhecer: 480, anoitecer: 1200, rampa: 30, niveis: [50, 50, 50, 50], siesta: { inicio: 720, fim: 900 } });
  assert.equal(a.pontos.length, 6);
  assert.deepEqual(nivelNaHora(a, 800), [0, 0, 0, 0]);
  assert.equal(horasDeLuz(a), 9);
  assert.throws(() => gerarDia({ amanhecer: 600, anoitecer: 660, rampa: 60, niveis: [1, 1, 1, 1] }));
});

test('aclimatacao sobe de 50% a 100% em 14 dias', () => {
  const cfg = { inicio: '2026-01-01T00:00:00Z', dias: 14, de: 50 };
  assert.equal(fatorAclimatacao(cfg, new Date('2026-01-01T01:00:00Z')), 0.5);
  assert.equal(fatorAclimatacao(cfg, new Date('2026-01-08T01:00:00Z')), 0.75);
  assert.equal(fatorAclimatacao(cfg, new Date('2026-03-01T00:00:00Z')), 1);
});

async function montar({ hora = 12 } = {}) {
  const demo = transporteDemo();
  const lampada = new Lampada(demo, { esperar: async () => {} });
  await lampada.iniciar();
  const relogio = { d: new Date(2026, 11, 12, hora, 0, 0) };
  const memoria = { base: null, temporario: null, aclimatacao: null };
  const opcoes = { duracao: 20, rampa: true };
  const controle = new Controle(lampada, {
    memoria, agora: () => relogio.d, esperar: async () => {},
    duracao: () => opcoes.duracao, comRampa: () => opcoes.rampa,
  });
  await controle.sincronizar();
  const niveisEnviados = () => demo.escritos.filter((c) => c.startsWith('rtvall00'))
    .map((c) => [0, 1, 2, 3].map((i) => Number(c.slice(8 + i * 3, 11 + i * 3))));
  const gravada = (minuto) => nivelNaHora(deRegistros(lampada.registros), minuto);
  return { demo, lampada, controle, memoria, opcoes, relogio, niveisEnviados, gravada };
}

test('conectar nao muda nada: so o aperto de mao', async () => {
  const { demo, lampada, memoria } = await montar();
  assert.deepEqual(demo.escritos, ['xd_ble_flagpass001']);
  assert.equal(lampada.agendaCompleta, true);
  assert.equal(memoria.base.agenda.anoitecer, 21 * 60);
});

const agenda = dia(); // 10:00 a 18:00, rampa de 60 min, [80,40,20,0]

test('rampa longa fica gravada na lampada', async () => {
  const { controle, lampada, opcoes, gravada, memoria } = await montar();
  opcoes.duracao = 1800;
  await controle.irPara([0, 0, 0, 100]);
  assert.equal(lampada.estado.auto, true);
  assert.deepEqual(gravada(720), [60, 50, 40, 40]); // comeca de onde estava
  assert.deepEqual(gravada(735), [30, 25, 20, 70]); // meio do caminho
  assert.deepEqual(gravada(750), [0, 0, 0, 100]);
  assert.deepEqual(gravada(1000), [0, 0, 0, 100]); // e fica
  assert.equal(memoria.temporario.fim, 750);
  assert.equal(memoria.base.agenda.anoitecer, 21 * 60); // agenda normal preservada
});

test('rampa desligada grava a cor para valer na hora', async () => {
  const { controle, opcoes, gravada } = await montar();
  opcoes.rampa = false;
  await controle.irPara([10, 20, 30, 40]);
  assert.deepEqual(gravada(720.5), [10, 20, 30, 40]);
});

test('rampa de 20 s e feita pelo celular, sem salto, e depois fica gravada', async () => {
  const { controle, niveisEnviados, gravada } = await montar();
  await controle.irPara([0, 0, 0, 0]);
  const n = niveisEnviados();
  for (let i = 1; i < n.length; i++) for (let c = 0; c < 4; c++) assert.ok(Math.abs(n[i][c] - n[i - 1][c]) <= 6);
  assert.deepEqual(gravada(720.5), [0, 0, 0, 0]);
});

test('desligar em 1 hora apaga sozinho e a manha continua normal', async () => {
  const { controle, opcoes, gravada } = await montar();
  opcoes.duracao = 3600;
  await controle.desligar();
  assert.deepEqual(gravada(750), [30, 25, 20, 20]);
  assert.deepEqual(gravada(780), [0, 0, 0, 0]);
  assert.deepEqual(gravada(600), [60, 50, 40, 40]);
});

test('trocar o tempo no meio da rampa refaz a partir de onde esta', async () => {
  const { controle, opcoes, relogio, gravada, memoria } = await montar();
  opcoes.duracao = 3600;
  await controle.irPara([0, 0, 0, 100]);
  relogio.d = new Date(2026, 11, 12, 12, 30, 0);
  opcoes.duracao = 10800;
  await controle.refazer();
  assert.deepEqual(gravada(750), [30, 25, 20, 70]);
  assert.equal(memoria.temporario.fim, 750 + 180);
});

test('no dia seguinte volta sozinho para a agenda normal ao conectar', async () => {
  const { controle, relogio, opcoes, memoria, gravada } = await montar();
  opcoes.rampa = false;
  await controle.irPara([10, 10, 10, 10]);
  relogio.d = new Date(2026, 11, 13, 12, 0, 0);
  await controle.sincronizar();
  assert.equal(memoria.temporario, null);
  assert.deepEqual(gravada(720), [60, 50, 40, 40]);
});

test('modo foto sobe, segura e volta pela propria lampada', async () => {
  const { controle, opcoes, gravada } = await montar();
  opcoes.rampa = false;
  await controle.foto(10);
  assert.deepEqual(gravada(725), [100, 100, 100, 100]);
  assert.deepEqual(gravada(732), [60, 50, 40, 40]);
});

test('programa temporario respeita o limite de 8 pontos e a ordem', () => {
  const cheia = { amanhecer: 60, anoitecer: 1300, pontos: [100, 200, 300, 400, 800, 900, 1000, 1100].map((m) => ({ minuto: m, niveis: [1, 1, 1, 1] })) };
  for (const para of [null, [50, 50, 50, 50], [0, 0, 0, 0]]) {
    const { agenda: a } = compor({ base: cheia, agora: 500, de: [9, 9, 9, 9], para, rampa: 30 });
    assert.ok(a.pontos.length <= 8);
    assert.ok(a.pontos.every((p, i) => p.minuto > a.amanhecer && p.minuto < a.anoitecer && (i === 0 || p.minuto > a.pontos[i - 1].minuto)));
  }
});

test('operacao nova substitui a que estava na fila', async () => {
  const { controle, opcoes, gravada } = await montar();
  opcoes.rampa = false;
  const primeira = controle.irPara([100, 100, 100, 100]);
  const segunda = controle.irPara([5, 5, 5, 5]);
  assert.equal(await primeira, false);
  assert.equal(await segunda, true);
  assert.deepEqual(gravada(720), [5, 5, 5, 5]);
});

test('gravar a agenda normal escreve exatamente os pontos', async () => {
  const { controle, opcoes, lampada } = await montar();
  opcoes.rampa = false;
  await controle.salvarAgenda(agenda, Array(7).fill(true));
  assert.deepEqual(deRegistros(lampada.registros), agenda);
});

test('voltando para a agenda em rampa, o destino nao e o escuro do comeco', async () => {
  const { controle, opcoes } = await montar();
  opcoes.rampa = false;
  await controle.irPara([0, 0, 0, 0]);
  opcoes.rampa = true;
  opcoes.duracao = 1800;
  await controle.voltarAgenda();
  assert.deepEqual(controle.alvo(), [60, 50, 40, 40]);
});
