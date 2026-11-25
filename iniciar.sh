#!/data/data/com.termux/files/usr/bin/bash
# Liga o robô e abre o painel. Se cair, volta sozinho em 10s.
cd "$(dirname "$0")"
PAINEL="http://localhost:8080"

# já está rodando? só abre o painel
if curl -s -m 2 "$PAINEL/api/resumo" >/dev/null 2>&1; then
  echo "🌱 O robô já está ligado. Abrindo o painel..."
  command -v termux-open-url >/dev/null && termux-open-url "$PAINEL"
  exit 0
fi

command -v termux-wake-lock >/dev/null && termux-wake-lock
( sleep 7; command -v termux-open-url >/dev/null && termux-open-url "$PAINEL" ) &

echo "🌱 Ligando o robô PomarApp... (painel: $PAINEL)"
while true; do
  node src/index.js
  echo "Robô parou (código $?). Religando em 10s... (para sair de vez: Ctrl+C duas vezes)"
  sleep 10
done
