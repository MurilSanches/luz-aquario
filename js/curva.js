// Agenda: { amanhecer: minuto|null, anoitecer: minuto|null, pontos: [{ minuto, niveis }] }
import { AMANHECER, ANOITECER, PONTOS_COR, registroVazio } from './protocolo.js';

export const HORAS_LIMITE = 8;
const APAGADO = [0, 0, 0, 0];
const ordenar = (pontos) => [...pontos].sort((a, b) => a.minuto - b.minuto);
const temJanela = (a) => a.amanhecer != null && a.anoitecer != null && a.amanhecer < a.anoitecer;

export function deRegistros(registros) {
  const ativo = (slot) => (registros[slot]?.ativo ? registros[slot].minuto : null);
  const pontos = registros.slice(0, PONTOS_COR)
    .filter((r) => r?.ativo)
    .map((r) => ({ minuto: r.minuto, niveis: [...r.niveis] }));
  return { amanhecer: ativo(AMANHECER), anoitecer: ativo(ANOITECER), pontos: ordenar(pontos) };
}

export function paraRegistros(agenda) {
  const pontos = ordenar(agenda.pontos);
  const registros = Array.from({ length: PONTOS_COR }, (_, slot) =>
    pontos[slot] ? { slot, ativo: true, minuto: pontos[slot].minuto, niveis: pontos[slot].niveis } : registroVazio(slot));
  for (const [slot, minuto] of [[AMANHECER, agenda.amanhecer], [ANOITECER, agenda.anoitecer]]) {
    registros.push(minuto == null ? registroVazio(slot) : { slot, ativo: true, minuto, niveis: [...APAGADO] });
  }
  return registros;
}

function chaves(agenda) {
  return [
    { minuto: agenda.amanhecer, niveis: APAGADO },
    ...ordenar(agenda.pontos).filter((p) => p.minuto > agenda.amanhecer && p.minuto < agenda.anoitecer),
    { minuto: agenda.anoitecer, niveis: APAGADO },
  ];
}

// Intensidade prevista num minuto do dia (aceita fracao). null = sem agenda.
export function nivelNaHora(agenda, minuto) {
  if (!temJanela(agenda)) return null;
  const k = chaves(agenda);
  if (minuto <= k[0].minuto || minuto >= k[k.length - 1].minuto) return [...APAGADO];
  const i = k.findIndex((p) => p.minuto >= minuto);
  const a = k[i - 1];
  const b = k[i];
  const t = (minuto - a.minuto) / (b.minuto - a.minuto);
  return a.niveis.map((v, c) => Math.round(v + (b.niveis[c] - v) * t));
}

export function validar(agenda) {
  if (agenda.amanhecer == null || agenda.anoitecer == null) return 'Defina amanhecer e anoitecer.';
  if (agenda.amanhecer >= agenda.anoitecer) return 'O amanhecer precisa ser antes do anoitecer.';
  if (agenda.pontos.length > PONTOS_COR) return `A lâmpada aceita no máximo ${PONTOS_COR} pontos de cor.`;
  if (!agenda.pontos.length) return 'Crie pelo menos um ponto de cor.';
  const minutos = agenda.pontos.map((p) => p.minuto);
  if (new Set(minutos).size !== minutos.length) return 'Dois pontos estão no mesmo horário.';
  if (minutos.some((m) => m <= agenda.amanhecer || m >= agenda.anoitecer)) {
    return 'Todo ponto de cor precisa ficar entre o amanhecer e o anoitecer.';
  }
  return null;
}

// Monta um dia com rampa de subida e descida (e pausa opcional no meio).
export function gerarDia({ amanhecer, anoitecer, rampa, niveis, siesta }) {
  const luz = () => [...niveis];
  const escuro = () => [...APAGADO];
  const marcos = [[amanhecer + rampa, luz()]];
  if (siesta) {
    marcos.push([siesta.inicio - rampa, luz()], [siesta.inicio, escuro()], [siesta.fim, escuro()], [siesta.fim + rampa, luz()]);
  }
  marcos.push([anoitecer - rampa, luz()]);
  const horarios = [amanhecer, ...marcos.map((m) => m[0]), anoitecer];
  if (rampa < 1 || horarios.some((m, i) => i > 0 && m <= horarios[i - 1])) {
    throw new Error('Não cabe: aumente o período de luz ou diminua a rampa.');
  }
  return { amanhecer, anoitecer, pontos: marcos.map(([minuto, n]) => ({ minuto, niveis: n })) };
}

export function horasDeLuz(agenda) {
  if (!temJanela(agenda)) return 0;
  const k = chaves(agenda);
  let total = 0;
  for (let i = 1; i < k.length; i++) {
    if ([...k[i - 1].niveis, ...k[i].niveis].some((v) => v > 0)) total += k[i].minuto - k[i - 1].minuto;
  }
  return total / 60;
}

export function escalar(agenda, fator) {
  return { ...agenda, pontos: agenda.pontos.map((p) => ({ minuto: p.minuto, niveis: p.niveis.map((v) => Math.round(v * fator)) })) };
}

// Comeca em `de`% e chega a 100% depois de `dias`.
export function fatorAclimatacao({ inicio, dias, de }, agora) {
  const passados = Math.max(0, Math.floor((agora - new Date(inicio)) / 86400000));
  const base = de / 100;
  return Math.round((base + (1 - base) * Math.min(1, passados / dias)) * 100) / 100;
}
