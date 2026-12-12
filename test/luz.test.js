import test from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../js/protocolo.js';
import { deRegistros, paraRegistros, nivelNaHora, gerarDia, validar, horasDeLuz, fatorAclimatacao } from '../js/curva.js';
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
  const controle = new Controle(lampada, {
    agora: () => new Date(2026, 11, 12, hora, 0, 0), esperar: async () => {}, duracao: () => 20,
  });
  const niveisEnviados = () => demo.escritos.filter((c) => c.startsWith('rtvall00'))
    .map((c) => [0, 1, 2, 3].map((i) => Number(c.slice(8 + i * 3, 11 + i * 3))));
  return { demo, lampada, controle, niveisEnviados };
}

function semSalto(lista, maximo) {
  for (let i = 1; i < lista.length; i++) {
    for (let c = 0; c < 4; c++) {
      assert.ok(Math.abs(lista[i][c] - lista[i - 1][c]) <= maximo, `salto de ${lista[i - 1]} para ${lista[i]}`);
    }
  }
}

test('conectar so le: unico comando enviado e o aperto de mao', async () => {
  const { demo, lampada } = await montar();
  assert.deepEqual(demo.escritos, ['xd_ble_flagpass001']);
  assert.equal(lampada.agendaCompleta, true);
  assert.equal(deRegistros(lampada.registros).anoitecer, 21 * 60);
});

test('desligar desce em rampa e so entao corta a energia', async () => {
  const { demo, lampada, controle, niveisEnviados } = await montar();
  await controle.desligar();
  const n = niveisEnviados();
  assert.deepEqual(n[0], [60, 50, 40, 40]); // segura a luz da agenda ao sair do automatico
  assert.deepEqual(n.at(-1), [0, 0, 0, 0]);
  semSalto(n, 6);
  assert.equal(demo.escritos.at(-1), 'app_pwm_on000000');
  assert.equal(lampada.estado.ligada, false);
});

test('ligar comeca do zero, sobe em rampa e volta para a agenda', async () => {
  const { demo, lampada, controle, niveisEnviados } = await montar();
  await controle.desligar();
  demo.escritos.length = 0;
  await controle.ligar([10, 10, 10, 10]);
  const n = niveisEnviados();
  assert.deepEqual(n[0], [0, 0, 0, 0]);
  assert.deepEqual(n.at(-1), [60, 50, 40, 40]);
  semSalto(n, 6);
  assert.equal(lampada.estado.auto, true);
});

test('gravar agenda segura a luz, grava 10 registros e sobe suave', async () => {
  const { demo, lampada, controle, niveisEnviados } = await montar();
  await controle.gravarAgenda(dia(), Array(7).fill(true));
  assert.equal(demo.escritos.filter((c) => c.startsWith('w_a_d')).length, 10);
  semSalto(niveisEnviados(), 6);
  assert.deepEqual(niveisEnviados().at(-1), [80, 40, 20, 0]);
  assert.equal(lampada.estado.auto, true);
});

test('operacao nova cancela a rampa em andamento', async () => {
  const { controle, lampada } = await montar();
  const primeira = controle.irPara([100, 100, 100, 100]);
  const segunda = controle.irPara([0, 0, 0, 0]);
  assert.equal(await primeira, false);
  assert.equal(await segunda, true);
  assert.deepEqual(lampada.estado.niveis, [0, 0, 0, 0]);
});

test('com a rampa desligada a cor muda em um comando so', async () => {
  const { controle, niveisEnviados } = await montar();
  await controle.irPara([10, 10, 10, 10]);
  const antes = niveisEnviados().length;
  controle.comRampa = () => false;
  await controle.irPara([100, 100, 100, 100]);
  assert.deepEqual(niveisEnviados().slice(antes), [[100, 100, 100, 100]]);
});
