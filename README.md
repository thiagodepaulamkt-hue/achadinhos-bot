# 🌱 Robô PomarApp: Achadinhos de Jardinagem

Posta sozinho nos grupos de WhatsApp ofertas de **mudas, plantas e jardinagem** da **Shopee** e do **Mercado Livre**, com seu link de afiliado. Tudo se ajusta por um **painel no navegador do celular**: horários, frequência, produtos, contas e texto da mensagem.

- As lojas se alternam a cada post (ML, Shopee, ML...).
- **Mudas intercaladas**: metade dos posts é muda (orquídeas, rosa do deserto, frutíferas...).
- Só produto com comissão **≥ 8%**, boa nota e com vendas.
- Não repete produto. Também barra o mesmo produto vindo de outro vendedor ou de outro link no mesmo dia.
- Gratuito. Roda no próprio Android, pelo app Termux.

---

## Instalação (no seu celular)

1. Instale o **Termux** pelo **F-Droid**: https://f-droid.org/packages/com.termux/
   (não use a versão da Play Store, ela está desatualizada e não funciona)
2. Abra o Termux, cole este comando e aperte Enter:
   ```bash
   pkg install -y curl && curl -fsSL https://raw.githubusercontent.com/thiagodepaulamkt-hue/achadinhos-bot/main/instalar.sh | bash
   ```
   Leva uns 5 minutos. Se aparecer alguma pergunta, aperte Enter.
3. No fim, o **painel abre sozinho no navegador** (endereço: `http://localhost:8080`).
   Salve esse endereço nos favoritos, ou use "Adicionar à tela inicial" para ficar com cara de app.

Depois disso, **toda vez que abrir o Termux o robô liga sozinho**.

## Primeira configuração (no painel)

1. **Contas** → número do **chip dos achadinhos** e **seu número pessoal** → **Salvar**.
2. **Início** → aparece um **código de 8 letras**. No **celular do chip**: WhatsApp → **⋮ → Dispositivos conectados → Conectar dispositivo → Conectar com número de telefone** → digite o código.
3. **Contas** → Shopee (AppID e Secret), % de comissão do ML e, se quiser link curto, o cookie do ML. Cada campo tem um "Onde pego isso?".
4. **Início → Mandar teste no meu WhatsApp**: o post chega no seu número pessoal.

## Pra não parar quando a tela apagar
- Na notificação do Termux, toque em **"Acquire wakelock"** (o robô já tenta fazer isso sozinho).
- **Configurações → Apps → Termux → Bateria → "Sem restrições"**.
- Xiaomi, Samsung e Motorola: ative **"Início automático"** para o Termux e **trave o Termux nos apps recentes** (cadeado).
- Para ligar sozinho quando o celular reiniciar: instale o app **Termux:Boot** (F-Droid) e abra ele 1 vez.
- **Não feche o Termux** pelo botão "Exit" da notificação.

O celular do chip só precisa ficar ligado, com internet, e **abrir o WhatsApp pelo menos 1 vez a cada 10 dias**.

## Comandos pelo WhatsApp (do seu número pessoal, no privado do chip)
`!teste` · `!teste shopee muda` · `!agora` · `!pausar` · `!voltar` · `!status`

## Atualizar
Painel → **Registro → Atualizar robô**.
