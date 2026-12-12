// Com a rampa ligada (padrao) a luz nunca muda de uma vez; desligada, muda na hora.
import { deRegistros, nivelNaHora, paraRegistros } from './curva.js';

const APAGADO = [0, 0, 0, 0];

function esperarPadrao(ms, sinal) {
  return new Promise((resolve) => {
    if (sinal?.aborted) return resolve();
    const fim = () => {
      clearTimeout(id);
      sinal?.removeEventListener('abort', fim);
      resolve();
    };
    const id = setTimeout(fim, ms);
    sinal?.addEventListener('abort', fim);
  });
}

export async function rampa({ de, para, segundos, enviar, esperar, sinal }) {
  if (de.every((v, i) => v === para[i])) return true;
  const passos = Math.max(1, Math.ceil(segundos));
  const intervalo = (segundos * 1000) / passos;
  let ultimo = String(de);
  for (let i = 1; i <= passos; i++) {
    if (sinal?.aborted) return false;
    const nivel = de.map((v, c) => Math.round(v + ((para[c] - v) * i) / passos));
    if (String(nivel) !== ultimo) {
      await enviar(nivel);
      ultimo = String(nivel);
    }
    if (i < passos) await esperar(intervalo, sinal);
  }
  return true;
}

export class Controle {
  constructor(lampada, { agora = () => new Date(), esperar = esperarPadrao, duracao = () => 60, comRampa = () => true, aoMudar = () => {} } = {}) {
    Object.assign(this, { lampada, agora, esperar, duracao, comRampa, aoMudar });
    this.atual_ = Promise.resolve();
    this.abortar = null;
  }

  // Previsao da agenda para agora. null se hoje nao ha agenda rodando.
  agendado() {
    const d = this.agora();
    if (!this.lampada.semana?.[d.getDay()]) return null;
    const minuto = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
    return nivelNaHora(deRegistros(this.lampada.registros), minuto);
  }

  // O que a lampada deve estar mostrando.
  atual() {
    const { ligada, auto, niveis } = this.lampada.estado;
    if (!ligada) return [...APAGADO];
    if (auto) return this.agendado() ?? [...niveis];
    return [...niveis];
  }

  cancelar() {
    this.abortar?.abort();
  }

  // Uma operacao por vez: a nova cancela a anterior.
  operar(tarefa) {
    this.cancelar();
    const controlador = new AbortController();
    this.abortar = controlador;
    const resultado = this.atual_.then(() => (controlador.signal.aborted ? false : tarefa(controlador.signal)));
    this.atual_ = resultado.catch(() => {});
    return resultado.finally(() => this.aoMudar());
  }

  async rampar(para, sinal, segundos) {
    if (!this.comRampa()) {
      if (sinal.aborted) return false;
      await this.lampada.niveis(para);
      this.aoMudar();
      return true;
    }
    const de = [...this.lampada.estado.niveis];
    const maiorSalto = Math.max(...para.map((v, i) => Math.abs(v - de[i])));
    const tempo = segundos ?? Math.max(3, (this.duracao() * maiorSalto) / 100);
    return rampa({
      de, para, segundos: tempo, sinal, esperar: this.esperar,
      enviar: async (nivel) => {
        await this.lampada.niveis(nivel);
        this.aoMudar();
      },
    });
  }

  // Passa para manual segurando a luz que ja esta acesa.
  async assumirManual() {
    const { ligada, auto } = this.lampada.estado;
    if (ligada && !auto) return;
    const nivel = this.atual();
    if (!ligada) await this.lampada.definirModo({ ligada: false, auto: false });
    await this.lampada.niveis(nivel);
    await this.lampada.definirModo({ ligada: true, auto: false });
    await this.lampada.niveis(nivel);
  }

  irPara(alvo) {
    return this.operar(async (sinal) => {
      await this.assumirManual();
      return this.rampar(alvo, sinal);
    });
  }

  desligar() {
    return this.operar(async (sinal) => {
      if (!this.lampada.estado.ligada) return true;
      await this.assumirManual();
      if (!(await this.rampar([...APAGADO], sinal))) return false;
      await this.lampada.definirModo({ ligada: false, auto: false });
      return true;
    });
  }

  // Se a agenda pede luz agora, sobe ate ela e devolve o controle para a lampada.
  ligar(reserva) {
    return this.operar(async (sinal) => {
      const previsto = this.agendado();
      const temAgenda = previsto?.some((v) => v > 0);
      await this.assumirManual();
      if (!(await this.rampar(temAgenda ? previsto : reserva, sinal))) return false;
      if (temAgenda) await this.lampada.definirModo({ ligada: true, auto: true });
      return true;
    });
  }

  voltarAgenda() {
    return this.operar((sinal) => this.retomar(sinal));
  }

  async retomar(sinal) {
    await this.assumirManual();
    if (!(await this.rampar(this.agendado() ?? [...APAGADO], sinal))) return false;
    await this.lampada.definirModo({ ligada: true, auto: true });
    return true;
  }

  // registros: os 10 da lampada. Segura a luz enquanto grava, depois sobe/desce ate a nova agenda.
  gravarRegistros(registros, semana) {
    return this.operar(async (sinal) => {
      const estavaNaAgenda = this.lampada.estado.ligada && this.lampada.estado.auto;
      if (estavaNaAgenda) await this.assumirManual();
      await this.lampada.ajustarRelogio(this.agora());
      for (const registro of registros) await this.lampada.salvarRegistro(registro);
      await this.lampada.salvarSemana(semana);
      if (estavaNaAgenda) await this.retomar(sinal);
      return true;
    });
  }

  gravarAgenda(agenda, semana) {
    return this.gravarRegistros(paraRegistros(agenda), semana);
  }

  // Luz forte por um tempo e volta como estava.
  foto(minutos) {
    return this.operar(async (sinal) => {
      const { ligada, auto } = this.lampada.estado;
      const antes = this.atual();
      await this.assumirManual();
      if (!(await this.rampar([100, 100, 100, 100], sinal))) return false;
      await this.esperar(minutos * 60000, sinal);
      if (sinal.aborted) return false;
      if (ligada && auto) return this.retomar(sinal);
      if (!(await this.rampar(antes, sinal))) return false;
      if (!ligada) await this.lampada.definirModo({ ligada: false, auto: false });
      return true;
    });
  }
}
