// Toda cor vira um programa gravado na lampada, que continua valendo sem o celular.
// Rampa de 1 min ou mais: a propria lampada faz. Menor que isso: o celular faz.
import { compor, deRegistros, escalar, fatorAclimatacao, nivelNaHora, paraRegistros } from './curva.js';

const APAGADO = [0, 0, 0, 0];
const VAZIA = { amanhecer: null, anoitecer: null, pontos: [] };
const TODOS_OS_DIAS = Array(7).fill(true);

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
  // memoria: { base: {agenda, semana}, temporario, aclimatacao } (persistida por quem chama)
  constructor(lampada, {
    memoria, guardar = () => {}, agora = () => new Date(), esperar = esperarPadrao,
    duracao = () => 60, comRampa = () => true, aoMudar = () => {},
  }) {
    Object.assign(this, { lampada, memoria, guardar, agora, esperar, duracao, comRampa, aoMudar });
    this.anterior = Promise.resolve();
    this.abortar = null;
    this.pedido = null;
  }

  momento() {
    const d = this.agora();
    return {
      d,
      data: d.toDateString(),
      minuto: d.getHours() * 60 + d.getMinutes(),
      fracao: d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60,
    };
  }

  // Agenda normal, ja com a aclimatacao.
  efetiva() {
    const { base, aclimatacao } = this.memoria;
    if (!base) return VAZIA;
    return aclimatacao ? escalar(base.agenda, fatorAclimatacao(aclimatacao, this.agora())) : base.agenda;
  }

  baseDeHoje() {
    return this.memoria.base?.semana[this.agora().getDay()] ? this.efetiva() : VAZIA;
  }

  // O que o programa gravado na lampada preve para agora.
  agendado() {
    const { d, fracao } = this.momento();
    if (!this.lampada.semana?.[d.getDay()]) return null;
    return nivelNaHora(deRegistros(this.lampada.registros), fracao);
  }

  atual() {
    const { ligada, auto, niveis } = this.lampada.estado;
    if (!ligada) return [...APAGADO];
    if (auto) return this.agendado() ?? [...niveis];
    return [...niveis];
  }

  // Para onde a luz esta indo.
  alvo() {
    if (!this.lampada.estado.ligada) return [...APAGADO];
    if (this.pedido?.para) return [...this.pedido.para];
    const t = this.memoria.temporario;
    if (!this.pedido && t?.alvo) return [...t.alvo];
    // Voltando para a agenda: o destino e o que ela pede no fim da rampa.
    if (this.pedido || (t && !t.foto && this.emRampa())) {
      return nivelNaHora(this.baseDeHoje(), this.pedido ? this.momento().minuto : t.fim) ?? this.atual();
    }
    return this.atual();
  }

  emRampa() {
    const t = this.memoria.temporario;
    const { data, fracao } = this.momento();
    return !!t && t.data === data && fracao < t.fim;
  }

  cancelar() {
    this.abortar?.abort();
  }

  // Uma operacao por vez: a nova cancela a anterior.
  operar(tarefa) {
    this.cancelar();
    const controlador = new AbortController();
    this.abortar = controlador;
    const resultado = this.anterior.then(() => (controlador.signal.aborted ? false : tarefa(controlador.signal)));
    this.anterior = resultado.catch(() => {});
    return resultado.finally(() => {
      if (this.abortar === controlador) this.pedido = null;
      this.aoMudar();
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

  // Grava o que mudou e deixa a lampada seguir sozinha.
  async programar(registros, semana, temporario) {
    const { data } = this.momento();
    this.memoria.temporario = { ...temporario, data, pendente: true };
    this.guardar();
    await this.lampada.ajustarRelogio(this.agora());
    for (const novo of registros) {
      const velho = this.lampada.registros[novo.slot];
      const igual = velho && velho.ativo === novo.ativo && velho.minuto === novo.minuto
        && String(velho.niveis) === String(novo.niveis);
      if (!igual) await this.lampada.salvarRegistro(novo);
    }
    if (String(this.lampada.semana?.map(Boolean)) !== String(semana.map(Boolean))) await this.lampada.salvarSemana(semana);
    await this.lampada.definirModo({ ligada: true, auto: true });
    this.memoria.temporario = temporario;
    const ac = this.memoria.aclimatacao;
    if (ac) {
      ac.fator = fatorAclimatacao(ac, this.agora());
      if (ac.fator >= 1) this.memoria.aclimatacao = null;
    }
    this.guardar();
  }

  // para = null volta para a agenda normal. manter = minutos nas cores antes de voltar (modo foto).
  mudar(para, { instantaneo = false, manter = null } = {}) {
    if (!this.lampada.agendaCompleta) {
      return Promise.reject(new Error('Não li a agenda inteira da lâmpada; reconecte antes de mudar.'));
    }
    const operacao = this.operar(async (sinal) => {
      const comRampa = !instantaneo && this.comRampa();
      const segundos = this.duracao();
      let naLampada = comRampa && segundos >= 60;
      if (comRampa && !naLampada) {
        await this.assumirManual();
        const destino = para ?? nivelNaHora(this.baseDeHoje(), this.momento().minuto) ?? APAGADO;
        const chegou = await rampa({
          de: [...this.lampada.estado.niveis], para: destino, segundos, sinal, esperar: this.esperar,
          enviar: async (nivel) => {
            await this.lampada.niveis(nivel);
            this.aoMudar();
          },
        });
        if (!chegou) return false;
      }
      await this.assumirManual();
      const { d, data, minuto } = this.momento();
      const de = [...this.lampada.estado.niveis];
      if (naLampada && !para) {
        const previsto = nivelNaHora(this.baseDeHoje(), minuto) ?? APAGADO;
        if (previsto.every((v, i) => Math.abs(v - de[i]) <= 3)) naLampada = false;
      }
      const semana = [...this.memoria.base.semana];
      if (!para && !naLampada) {
        await this.programar(paraRegistros(this.efetiva()), semana, null);
        return true;
      }
      const { agenda, fim } = compor({
        base: this.baseDeHoje(), agora: minuto, de, para, manter,
        rampa: naLampada ? Math.round(segundos / 60) : 0,
      });
      semana[d.getDay()] = true;
      const foto = manter != null;
      await this.programar(paraRegistros(agenda), semana, {
        data, foto, alvo: foto ? null : para, fim: foto ? fim + manter + 2 : fim,
      });
      return true;
    });
    this.pedido = { para: manter == null ? para : null };
    return operacao;
  }

  irPara(alvo) {
    return this.mudar(alvo);
  }

  desligar() {
    return this.mudar([...APAGADO]);
  }

  // Se a agenda pede luz agora, volta para ela; senao usa as cores de reserva.
  ligar(reserva) {
    const previsto = nivelNaHora(this.baseDeHoje(), this.momento().minuto);
    return this.mudar(previsto?.some((v) => v > 0) ? null : reserva);
  }

  voltarAgenda() {
    return this.mudar(null);
  }

  foto(minutos) {
    return this.mudar([100, 100, 100, 100], { manter: minutos });
  }

  parar() {
    return this.mudar(this.atual(), { instantaneo: true });
  }

  // Depois de trocar o tempo ou o liga/desliga da rampa: aplica no que esta em andamento.
  refazer() {
    if (this.pedido) return this.mudar(this.pedido.para);
    const t = this.memoria.temporario;
    if (!t || t.foto || !this.emRampa()) return Promise.resolve(true);
    return this.mudar(t.alvo);
  }

  salvarAgenda(agenda, semana) {
    this.memoria.base = { agenda, semana: [...semana] };
    return this.mudar(null);
  }

  restaurar(registros, semana) {
    this.memoria.base = { agenda: deRegistros(registros), semana: [...semana] };
    this.memoria.aclimatacao = null;
    return this.operar(async () => {
      await this.assumirManual();
      await this.programar(registros, semana, null);
      return true;
    });
  }

  // Ao conectar: aprende a agenda da lampada e desfaz ajuste temporario de outro dia.
  async sincronizar() {
    if (!this.lampada.agendaCompleta) return false;
    const { temporario: t, aclimatacao: ac } = this.memoria;
    if (!t && (!ac || !this.memoria.base)) {
      this.memoria.base = {
        agenda: deRegistros(this.lampada.registros),
        semana: [...(this.lampada.semana ?? TODOS_OS_DIAS)],
      };
      this.guardar();
    }
    const { data, fracao } = this.momento();
    const venceu = t && (t.pendente || t.data !== data || (!t.alvo && fracao >= t.fim));
    const mudouAclimatacao = !t && ac && fatorAclimatacao(ac, this.agora()) !== ac.fator;
    if (venceu || mudouAclimatacao) return this.mudar(null);
    return true;
  }
}
