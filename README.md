# Luz do Aquário

Página web que controla por Bluetooth a luminária OceanTech NOUR (nome `TO-L-XXXX`).
Projeto pessoal, sem ligação com a Ocean Tech.

- iPhone: abrir no navegador **Bluefy**. Android/computador: Chrome.
- `?demo` no fim do endereço usa uma lâmpada de mentira.
- Rampa opcional. De 1 minuto para cima a própria lâmpada faz (programa temporário gravado nela); abaixo disso a tela precisa ficar aberta.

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

## Confirmado na lâmpada real (TO-L-D672)

Muda as cores pela página e sobe sozinha entre os pontos gravados.
