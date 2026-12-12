// Formato BLE das luminarias OceanTech NOUR (nome TO-L-XXXX).
// Referencia de comportamento: github.com/jeanthomaz/discus-fish-control (codigo proprio aqui).
// Canais, sempre nesta ordem: W, B, G, R.

const uuid = (curto) => `0000${curto}-0000-1000-8000-00805f9b34fb`;
export const UUIDS = {
  servico: uuid('ae00'),
  escrita: uuid('ae01'),
  semana: uuid('ae03'),
  estado: uuid('ae10'),
  alarme: uuid('ae11'),
};

export const PONTOS_COR = 8;
export const AMANHECER = 8;
export const ANOITECER = 9;
export const TOTAL_REGISTROS = 10;
export const APERTO = 'xd_ble_flagpass001';
export const CMD_FREQUENCIA = 'app_set_pwm_fre750';

const LIGADO_NO_REGISTRO = 0x1e; // "30" no comando de escrita

const dois = (n) => String(n).padStart(2, '0');
const hex = (n) => n.toString(16).padStart(2, '0');
const limitar = (n) => Math.max(0, Math.min(100, Math.round(n)));

export function quadro(comando, preencher = true) {
  const bytes = new Uint8Array(preencher ? 20 : comando.length);
  for (let i = 0; i < Math.min(comando.length, bytes.length); i++) bytes[i] = comando.charCodeAt(i);
  return bytes;
}

export function cmdNiveis(niveis) {
  return 'rtvall00' + niveis.map((n) => String(limitar(n)).padStart(3, '0')).join('');
}

export function cmdModo({ ligada, auto, extra = 0 }) {
  return `app_pwm_on${ligada ? '01' : '00'}${auto ? '01' : '00'}${hex(extra)}`;
}

export function lerEstado(b) {
  if (!b || b.length < 12 || (b[0] & 0x0f) !== 6) {
    throw new Error('Resposta de estado (AE10) inesperada');
  }
  return {
    ligada: (b[2] & 0x0f) === 1,
    auto: (b[3] & 0x0f) === 1,
    extra: b[4],
    niveis: [8, 9, 10, 11].map((i) => limitar(b[i])),
  };
}

// Domingo primeiro.
export function lerSemana(b) {
  if (!b || b.length < 7) return null;
  return Array.from({ length: 7 }, (_, i) => (b[i] & 0x0f) === 1);
}

export function cmdSemana(dias) {
  return 'app_week_data' + dias.map((d) => (d ? '1' : '0')).join('');
}

// Hora e minuto chegam em BCD: 0x21 = 21.
function bcd(byte) {
  const texto = byte.toString(16);
  return /^\d+$/.test(texto) ? Number(texto) : NaN;
}

export function lerAlarme(b) {
  if (!b || b.length < 8) return null;
  const slot = b[0] & 0x0f;
  if (slot >= TOTAL_REGISTROS) return null;
  if (b.slice(1, 8).every((x) => x === 0)) return registroVazio(slot);
  const hora = bcd(b[2]);
  const min = bcd(b[3]);
  if (!(hora < 24 && min < 60)) return null;
  return {
    slot,
    ativo: b[1] === LIGADO_NO_REGISTRO,
    minuto: hora * 60 + min,
    niveis: [4, 5, 6, 7].map((i) => limitar(b[i])),
  };
}

export function registroVazio(slot) {
  return { slot, ativo: false, minuto: 0, niveis: [0, 0, 0, 0] };
}

export function cmdPonto({ slot, ativo, minuto, niveis }) {
  if (!(slot >= 0 && slot < TOTAL_REGISTROS && minuto >= 0 && minuto < 1440)) {
    throw new Error('Ponto de agenda invalido');
  }
  // Amanhecer e anoitecer sao sempre luz zero.
  const luz = slot < PONTOS_COR ? niveis.map(limitar) : [0, 0, 0, 0];
  return `w_a_d${slot}${ativo ? '30' : '00'}${dois(Math.floor(minuto / 60))}${dois(minuto % 60)}${luz.map(hex).join('')}`;
}

export function cmdRelogio(data) {
  const segundos = Math.min(59, data.getSeconds() + 2); // compensa o envio
  return 'RTCSET' + dois(data.getFullYear() - 2000) + dois(data.getMonth() + 1) + '0' + data.getDay()
    + dois(data.getDate()) + dois(data.getHours()) + dois(data.getMinutes()) + dois(segundos);
}
