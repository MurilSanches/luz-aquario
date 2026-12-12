# Luz do Aquário

Página web que controla por Bluetooth a luminária OceanTech NOUR (nome `TO-L-XXXX`).
Projeto pessoal, sem ligação com a Ocean Tech.

- iPhone: abrir no navegador **Bluefy**. Android/computador: Chrome.
- `?demo` no fim do endereço usa uma lâmpada de mentira.
- Toda mudança de luz feita pela página é em rampa; a tela precisa ficar aberta até terminar.

## Desenvolvimento

Sem build. `npm test` roda os testes; `npm start` serve em http://localhost:8137.

| Arquivo | Conteúdo |
|---|---|
| `js/protocolo.js` | formato dos comandos BLE |
| `js/lampada.js` | fila de leitura/escrita |
| `js/controle.js` | rampas e sequências seguras |
| `js/curva.js` | agenda do dia |
| `js/transporte.js` | Web Bluetooth e lâmpada de demonstração |
| `js/app.js` | telas |

Referência de comportamento do protocolo: [Acará Controle](https://github.com/jeanthomaz/discus-fish-control).

## A confirmar na lâmpada real

Qual canal é qual cor; se ela faz transição suave entre os pontos; se trocar de automático para manual pisca; se a agenda roda com o celular longe.
