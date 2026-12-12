import { UUIDS } from './protocolo.js';

export async function conectarBluetooth(aoDesconectar) {
  if (!navigator.bluetooth) {
    throw new Error('Este navegador não tem Bluetooth. No iPhone, abra esta página no app Bluefy.');
  }
  const aparelho = await navigator.bluetooth.requestDevice({
    filters: [{ namePrefix: 'TO-L-' }],
    optionalServices: [UUIDS.servico],
  });
  aparelho.addEventListener('gattserverdisconnected', aoDesconectar);
  const gatt = await aparelho.gatt.connect();
  const servico = await gatt.getPrimaryService(UUIDS.servico);
  const c = {};
  for (const nome of ['escrita', 'estado', 'semana', 'alarme']) {
    c[nome] = await servico.getCharacteristic(UUIDS[nome]);
  }
  return {
    nome: aparelho.name,
    escrever: (bytes) => (c.escrita.writeValueWithResponse
      ? c.escrita.writeValueWithResponse(bytes)
      : c.escrita.writeValue(bytes)),
    ler: async (nome) => {
      const v = await c[nome].readValue();
      return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    },
    desconectar: () => aparelho.gatt.disconnect(),
  };
}

// Lampada de mentira (?demo) para usar a pagina sem Bluetooth e nos testes.
export function transporteDemo() {
  const estado = [6, 0, 1, 1, 0, 6, 0, 0, 26, 30, 30, 30, 8, 8, 8, 8];
  const semana = [1, 1, 1, 1, 1, 1, 1];
  const bcd = (n) => parseInt(String(n), 16);
  const alarmes = Array.from({ length: 10 }, (_, s) => [s, 0, 0, 0, 0, 0, 0, 0]);
  alarmes[0] = [0, 30, bcd(10), 0, 60, 50, 40, 40];
  alarmes[1] = [1, 30, bcd(20), 0, 60, 50, 40, 40];
  alarmes[8] = [8, 30, bcd(9), 0, 0, 0, 0, 0];
  alarmes[9] = [9, 30, bcd(21), 0, 0, 0, 0, 0];
  let leitura = 0;
  const escritos = [];
  return {
    nome: 'DEMO',
    escritos,
    estado,
    alarmes,
    async escrever(bytes) {
      const cmd = String.fromCharCode(...bytes).replace(/\0+$/, '');
      escritos.push(cmd);
      if (cmd.startsWith('rtvall00')) {
        for (let i = 0; i < 4; i++) estado[8 + i] = Number(cmd.slice(8 + i * 3, 11 + i * 3));
      } else if (cmd.startsWith('app_pwm_on')) {
        estado[2] = Number(cmd.slice(10, 12));
        estado[3] = Number(cmd.slice(12, 14));
      } else if (cmd.startsWith('w_a_d')) {
        const slot = Number(cmd[5]);
        alarmes[slot] = [slot, Number(cmd.slice(6, 8)), bcd(cmd.slice(8, 10)), bcd(cmd.slice(10, 12)),
          ...[0, 1, 2, 3].map((i) => parseInt(cmd.slice(12 + i * 2, 14 + i * 2), 16))];
      } else if (cmd.startsWith('app_week_data')) {
        for (let i = 0; i < 7; i++) semana[i] = Number(cmd[13 + i]);
      }
    },
    async ler(nome) {
      if (nome === 'estado') return Uint8Array.from(estado);
      if (nome === 'semana') return Uint8Array.from(semana);
      return Uint8Array.from(alarmes[leitura++ % 10]);
    },
    desconectar() {},
  };
}
