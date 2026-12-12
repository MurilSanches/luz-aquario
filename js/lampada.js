// Conversa com a lampada por um "transporte": { escrever(bytes), ler(nome) }.
// Uma operacao BLE por vez.
import * as p from './protocolo.js';

export class Lampada {
  constructor(transporte, { log = () => {}, esperar } = {}) {
    this.transporte = transporte;
    this.log = log;
    this.esperar = esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.fila = Promise.resolve();
    this.estado = null;
    this.semana = null;
    this.registros = [];
  }

  naFila(tarefa) {
    const resultado = this.fila.then(tarefa);
    this.fila = resultado.catch(() => {});
    return resultado;
  }

  enviar(comando, preencher = true) {
    return this.naFila(async () => {
      this.log(`> ${comando}`);
      await this.transporte.escrever(p.quadro(comando, preencher));
    });
  }

  ler(nome) {
    return this.naFila(async () => {
      const bytes = await this.transporte.ler(nome);
      this.log(`< ${nome} ${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
      return bytes;
    });
  }

  // So leitura, alem do aperto de mao: nao muda luz nem horarios.
  async iniciar() {
    await this.enviar(p.APERTO, false);
    this.estado = p.lerEstado(await this.ler('estado'));
    await this.esperar(300);
    this.semana = p.lerSemana(await this.ler('semana'));
    const registros = Array.from({ length: p.TOTAL_REGISTROS }, (_, slot) => p.registroVazio(slot));
    const vistos = new Set();
    // Cada leitura de AE11 devolve o proximo registro.
    for (let i = 0; i < p.TOTAL_REGISTROS; i++) {
      const registro = p.lerAlarme(await this.ler('alarme'));
      if (registro) {
        registros[registro.slot] = registro;
        vistos.add(registro.slot);
      }
      await this.esperar(120);
    }
    this.registros = registros;
    this.agendaCompleta = vistos.size === p.TOTAL_REGISTROS;
  }

  async definirModo({ ligada, auto }) {
    await this.enviar(p.cmdModo({ ligada, auto, extra: this.estado.extra }));
    this.estado = { ...this.estado, ligada, auto };
  }

  async niveis(niveis) {
    await this.enviar(p.cmdNiveis(niveis));
    this.estado = { ...this.estado, niveis: [...niveis] };
  }

  async salvarRegistro(registro) {
    await this.enviar(p.cmdPonto(registro));
    this.registros[registro.slot] = registro;
  }

  async salvarSemana(dias) {
    await this.enviar(p.cmdSemana(dias));
    await this.enviar(p.CMD_FREQUENCIA);
    this.semana = [...dias];
  }

  ajustarRelogio(data = new Date()) {
    return this.enviar(p.cmdRelogio(data));
  }
}
