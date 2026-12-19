# PoE2 Price Check

Price checker para Path of Exile 2 (Windows): passe o mouse num item, aperte o atalho e veja quanto itens parecidos estão custando.

## Instalar

Baixe na [página de releases](https://github.com/paulozy/poe2-pricecheck/releases/latest):

- **PoE2-Price-Check-Setup**: instalador, cria o atalho sozinho.
- **portable.zip**: sem instalar, é só extrair e abrir o `PoE2 Price Check.exe`.

O app não é assinado, então o Windows pode mostrar "O Windows protegeu o computador". Se você confia no app, clique em **Mais informações → Executar assim mesmo**.

## Usar

O app não abre janela: fica na bandeja, perto do relógio (quadradinho dourado). No jogo, passe o mouse em cima de um item e aperte **Alt+Mouse4** (botão lateral do mouse).
Pra trocar os atalhos: engrenagem do popup, ou **Atalhos** no menu da bandeja.

- **Raros/mágicos:** busca no trade oficial pelos atributos. Marque/desmarque atributos, ajuste os mínimos e clique em **Buscar**.
- **Uniques:** busca pelo nome.
- **Gemas:** busca por nome + nível + qualidade.
- **Currency, runas, essências etc.:** preço direto do poe.ninja, sem gastar consulta no trade.
- **Histórico:** aba Histórico no popup, ou clique no ícone da bandeja. Clicar numa busca abre ela no site do trade.
- **Liga:** escolha no popup ou no menu da bandeja (botão direito). Por padrão usa a liga atual softcore.
- **Esc** ou clicar fora fecha o popup.

### O que ele faz no seu PC

- Escuta teclado e mouse só pra reconhecer o atalho; nada é gravado nem enviado.
- Com o PoE2 em foco, aperta **Ctrl+Alt+C** (o "copiar item" do próprio jogo) e, se não vier nada, **Ctrl+C**. Depois devolve o texto que estava na área de transferência.
- Consulta `pathofexile.com` (trade) e `poe.ninja`. O trade tem limite de consultas por IP; se estourar, o popup mostra quanto esperar.
- Guarda configuração, histórico e cache em `%APPDATA%\poe2-pricecheck\`.

## Radar (opcional)

A aba **Radar** inicia e para o [POE2Radar](https://github.com/Sikaka/POE2Radar), um programa separado que **não vem junto**. Sem ele o price check funciona normalmente.

- **Alt+Mouse5** com o jogo em foco liga e desliga o radar (dá pra trocar na engrenagem).
- Escolha o `POE2Radar.Overlay.exe` na aba Radar. Ele roda como administrador, então o Windows pede permissão toda vez.
- O botão **Parar radar** depende de um comando que a versão oficial não tem; nela, feche com F9.
- O POE2Radar lê a memória do jogo, o que pode violar os termos do PoE2. Use por sua conta e risco.

## Desenvolvimento

```
npm install
npm start
```

- `npm test`, `npm run typecheck`
- `npm run dist`: gera o instalador e o zip em `release/`.

Projeto de fã, sem ligação com a Grinding Gear Games. Os dados em `test/fixtures` vêm da API do trade oficial. Código sob licença [MIT](LICENSE).
