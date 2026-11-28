#!/data/data/com.termux/files/usr/bin/bash
# Instalador do robô PomarApp no Termux (Android).
# Uso: curl -fsSL https://raw.githubusercontent.com/thiagodepaulamkt-hue/achadinhos-bot/main/instalar.sh | bash
set -e
REPO="https://github.com/thiagodepaulamkt-hue/achadinhos-bot.git"
PASTA="$HOME/achadinhos-bot"

echo "🌱 Instalando o robô PomarApp..."
yes | pkg upgrade -y -o Dpkg::Options::="--force-confnew" || true
pkg install -y -o Dpkg::Options::="--force-confnew" nodejs-lts git curl termux-tools

if [ -d "$PASTA/.git" ]; then
  echo "➡️  Já instalado, atualizando..."
  git -C "$PASTA" pull --ff-only
else
  git clone --depth 1 "$REPO" "$PASTA"
fi

cd "$PASTA"
npm install --no-audit --no-fund
[ -f config.json ] || cp config.example.json config.json

# liga o robô sempre que abrir o Termux
if ! grep -q "achadinhos-bot/iniciar.sh" "$HOME/.bashrc" 2>/dev/null; then
  cat >> "$HOME/.bashrc" <<'EOF'

# robô PomarApp: liga ao abrir o Termux
bash ~/achadinhos-bot/iniciar.sh
EOF
fi

# Termux:Boot (opcional): liga o robô quando o celular reiniciar
mkdir -p "$HOME/.termux/boot"
cat > "$HOME/.termux/boot/robo-pomarapp.sh" <<'EOF'
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
cd ~/achadinhos-bot && while true; do node src/index.js; sleep 10; done
EOF
chmod +x "$HOME/.termux/boot/robo-pomarapp.sh"

echo ""
echo "✅ Instalado! Ligando o robô e abrindo o painel no navegador..."
echo "   (se o navegador não abrir sozinho, acesse: http://localhost:8080)"
echo ""
exec bash "$PASTA/iniciar.sh"
