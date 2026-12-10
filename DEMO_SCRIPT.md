# Token Due-Diligence Agent — Roteiro do vídeo demo (≈3 minutos)

**Formato:** gravação de ecrã + voz (narração em português de Moçambique). Ter abertos: a app (link Vercel ou `localhost:3000`), um separador com o GeckoTerminal e outro com o Solscan.

**Dica:** antes de gravar, correr uma vez o BONK e o JUP para aquecer a cache (a API pública tem limite de ~30 chamadas/minuto). Na gravação, o resultado aparece em poucos segundos.

---

## 0:00 – 0:20 · O problema

**Ecrã:** página inicial do agente, caixa de pesquisa vazia.

**Narração:**
> "Olá, sou o Luis Robate, estudante de Informática em Tete, Moçambique. Na Solana aparecem milhares de tokens novos todos os dias. Antes de pôr dinheiro num deles, qualquer pessoa devia fazer uma análise: liquidez, quem tem os tokens, se o criador ainda pode imprimir mais. Isso leva horas. Fiz este **agente de due diligence** para a track *Long Tail: AI Agents* da Superteam e da CoinGecko."

---

## 0:20 – 0:45 · Como funciona

**Ecrã:** escrever `BONK` na caixa. Mostrar os botões "English memo" / "Memo em português" e escolher português. Clicar **Run due diligence**.

**Narração:**
> "Escrevo o ticker ou o endereço do token. O agente segue um plano fixo: vai à **API on-chain da CoinGecko** buscar preço, liquidez, pools, histórico de 30 dias e distribuição de detentores. Depois lê diretamente a conta *mint* na **blockchain Solana**. Cada número que encontra fica guardado como um facto, com a fonte."

---

## 0:45 – 1:30 · Resultado do BONK

**Ecrã:** mostrar o cabeçalho (nome, mint, links Solscan/GeckoTerminal/CoinGecko), o **Risk score**, os cartões de Liquidez / Top-10 holders / Mint authority / Freeze authority, e o gráfico de preço.

**Narração:**
> "Aqui está o BONK. Repare primeiro no endereço: o agente escolheu o BONK verdadeiro, e não uma cópia. Na pesquisa existe um token falso com o mesmo nome, que mostra 1,7 milhões de dólares de liquidez mas quase zero de volume. O agente dá prioridade a tokens com página na CoinGecko e com volume real, e assim evita essa armadilha.
> A autoridade de emissão e a de congelamento estão revogadas, lidas diretamente da Solana. Há cerca de um milhão de detentores e os 10 maiores têm à volta de 41%. Em baixo está o gráfico de 30 dias, com a queda máxima e a volatilidade."

---

## 1:30 – 2:05 · O memo com fontes

**Ecrã:** descer até ao memo. Passar o rato por um número e clicar num link, que abre o endpoint da CoinGecko. Mostrar a secção **Rule-based flags** e a tabela de fontes.

**Narração:**
> "Esta é a parte mais importante: o memo. Cada número tem um link para a chamada exata à API de onde veio. Clico aqui e abre o endpoint da CoinGecko com o mesmo valor. Se houver chave do Gemini, o memo é escrito por IA, mas a IA só vê a tabela de factos e tem de os citar pelo número. Assim não pode inventar valores. Sem chave, um modelo fixo escreve o mesmo memo com os mesmos factos.
> As bandeiras de risco são regras claras: autoridade ativa, liquidez fina, pool novo, concentração, queda forte."

---

## 2:05 – 2:35 · Token da long tail

**Ecrã:** pesquisar um token pequeno (por exemplo um meme recente da lista de pools da GeckoTerminal, ou colar um mint). Mostrar o risk score alto e as bandeiras vermelhas.

**Narração:**
> "Agora um token pequeno da *long tail*. O risco sobe logo: liquidez abaixo de 50 mil dólares, pool com poucos dias, e os 10 maiores detentores com a maior parte da oferta. Em segundos vejo o que levaria uma hora a verificar à mão."

---

## 2:35 – 2:50 · Transparência e API

**Ecrã:** abrir a secção **Agent trace**. Depois, noutro separador, abrir `/api/analyze?q=BONK&lang=pt` e mostrar o JSON.

**Narração:**
> "No *trace* vejo cada passo do agente, o tempo e se houve erro. Por exemplo, quando a RPC pública da Solana limita pedidos, isso aparece aqui e o agente usa os dados da CoinGecko. E tudo está disponível como API JSON, para outros agentes ou bots usarem."

---

## 2:50 – 3:00 · Fecho

**Ecrã:** voltar ao topo, mostrar "Data by CoinGecko".

**Narração:**
> "Token Due-Diligence Agent: dados on-chain da CoinGecko, verificação direta na Solana, e um memo em que cada número tem fonte. Código aberto, licença MIT. Obrigado!"

---

### Checklist de gravação
- [ ] Resolução 1080p, zoom do browser a 110–125% para o texto ficar legível
- [ ] Aquecer a cache (correr BONK e o token pequeno uma vez antes)
- [ ] Mostrar o link da CoinGecko a abrir (prova das fontes)
- [ ] Mencionar "Data by CoinGecko"
- [ ] Não mostrar nenhuma chave API nem o ficheiro `.env.local`
