#!/usr/bin/env bash
# =====================================================================
#  Checagem antes do deploy FTP (roda no GitHub Actions)
#  - aceita DEPLOY_ENABLED / FTP_SERVER_DIR / FTP_PROTOCOL como Secret OU Variable
#  - limpa o host ("ftp://1.2.3.4/" → "1.2.3.4")
#  - descobre a pasta certa e converte caminho absoluto (/home/...) que o FTP não entende
#  - TRAVA: recusa publicar numa pasta que pareça ser de outro site (Node, WordPress, raiz)
#  - FTPS primeiro; se o certificado não bater com o host, segue cifrado sem checar identidade
# =====================================================================
set -uo pipefail
out()  { echo "$1=$2" >> "${GITHUB_OUTPUT:-/dev/stdout}"; }
note() { echo "::notice::$1"; }
fail() { echo "::error::$1"; exit 1; }
trim() { printf '%s' "${1:-}" | tr -d '[:space:]'; }

EN="$(trim "${DEPLOY_ENABLED:-}" | tr '[:upper:]' '[:lower:]')"
if [ "$EN" != "true" ]; then
  note "Deploy desligado: crie DEPLOY_ENABLED = true (em Variables ou Secrets). Só os testes rodaram."
  out go false; exit 0
fi
[ -n "${FTP_SERVER:-}" ] && [ -n "${FTP_USERNAME:-}" ] && [ -n "${FTP_PASSWORD:-}" ] \
  || fail "Faltam FTP_SERVER, FTP_USERNAME ou FTP_PASSWORD nos Secrets."

# --- credenciais: remove espaços/quebras de linha coladas por engano (sem nunca exibir os valores)
RAWU="$FTP_USERNAME"; RAWP="$FTP_PASSWORD"
FTP_USERNAME="$(trim "$RAWU")"
FTP_PASSWORD="$(printf '%s' "$RAWP" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' | tr -d '\r\n')"
echo "::add-mask::$FTP_USERNAME"; echo "::add-mask::$FTP_PASSWORD"
[ "$RAWU" != "$FTP_USERNAME" ] && note "FTP_USERNAME tinha espaço ou quebra de linha nas pontas: removido."
[ "$RAWP" != "$FTP_PASSWORD" ] && note "FTP_PASSWORD tinha espaço ou quebra de linha nas pontas: removido."
diag() { # dicas sem revelar segredos
  local d="usuário com ${#FTP_USERNAME} caracteres"
  if [[ "$FTP_USERNAME" =~ ^u[0-9]+\.[A-Za-z0-9._-]+$ ]]; then d="$d, formato Hostinger OK (uNNNNNNNNN.nome)"
  else d="$d, FORA do formato Hostinger: copie o usuário completo da lista de Contas FTP (ex.: u123456789.deploy)"; fi
  echo "$d; senha com ${#FTP_PASSWORD} caracteres"
}

HOSTPORT="$(trim "$FTP_SERVER" | sed -E 's#^[a-zA-Z]+://##; s#/.*$##')"
HOST="${HOSTPORT%%:*}"; PORT="21"; [[ "$HOSTPORT" == *:* ]] && PORT="${HOSTPORT##*:}"
PROTO="$(trim "${FTP_PROTOCOL:-ftps}" | tr '[:upper:]' '[:lower:]')"; [ "$PROTO" = "ftp" ] || PROTO="ftps"
SEC="strict"
ERR="$(mktemp)"

list() { # lista nomes de uma pasta remota ($1 relativo à raiz do FTP)
  local flags=(-sS --max-time 40 --list-only --user "$FTP_USERNAME:$FTP_PASSWORD")
  if [ "$PROTO" = "ftps" ]; then flags+=(--ssl-reqd); [ "$SEC" = "loose" ] && flags+=(-k); fi
  curl "${flags[@]}" "ftp://$HOST:$PORT/$1" 2>"$ERR" | tr -d '\r'
  return "${PIPESTATUS[0]}"
}
has() { printf '%s\n' "$1" | grep -qx -- "$2"; }

ROOT="$(list "")"; rc=$?
if [ $rc -ne 0 ] && [ "$PROTO" = "ftps" ] && { [ $rc -eq 60 ] || [ $rc -eq 51 ] || grep -qi certificate "$ERR"; }; then
  SEC="loose"
  note "O certificado TLS do FTP não confere com '$HOST'. A conexão continua cifrada, sem checar a identidade do servidor."
  ROOT="$(list "")"; rc=$?
fi
if [ $rc -ne 0 ]; then
  if grep -q "530" "$ERR"; then
    fail "O servidor recusou usuário/senha (530). Diagnóstico: $(diag). Conta FTP criada há poucos minutos pode levar até ~10 min para valer. Em hPanel › Contas FTP use 'Mudar senha', cole a nova senha no Secret FTP_PASSWORD e rode de novo."
  fi
  fail "Não entrei no FTP ($PROTO://$HOST): $(head -c 240 "$ERR"). Se o erro citar TLS/SSL, crie FTP_PROTOCOL = ftp."
fi

DIR="$(trim "${FTP_SERVER_DIR:-}")"
if [[ "$DIR" == /* ]]; then
  REL="$(printf '%s' "$DIR" | sed -E 's#^.*/domains/[^/]+/##; s#^/+##')"
  if has "$ROOT" "public_html"; then DIR="$REL"; note "FTP_SERVER_DIR absoluto convertido para '$DIR'."
  else DIR=""; note "A conta FTP já está presa à pasta do painel: FTP_SERVER_DIR absoluto ignorado."; fi
fi
if [ -z "$DIR" ] || [ "$DIR" = "." ] || [ "$DIR" = "./" ]; then
  if has "$ROOT" "public_html" || has "$ROOT" "domains"; then
    fail "Essa conta FTP enxerga a raiz da hospedagem. Use uma conta FTP presa à pasta do painel, ou defina FTP_SERVER_DIR (ex.: public_html/)."
  fi
  DIR="./"
fi
[[ "$DIR" == */ ]] || DIR="$DIR/"

if [ "$DIR" = "./" ]; then TARGET="$ROOT"; else TARGET="$(list "$DIR")" || TARGET=""; fi
for bad in public_html domains wp-config.php wp-content package.json server.js app.js node_modules .next; do
  has "$TARGET" "$bad" && fail "A pasta de destino '$DIR' parece ser de OUTRO site (contém '$bad'). Deploy cancelado para não sobrescrever nada."
done

# credenciais limpas para o passo de envio (mascaradas acima)
if [ -n "${GITHUB_ENV:-}" ]; then echo "FTP_USER_CLEAN=$FTP_USERNAME" >> "$GITHUB_ENV"; echo "FTP_PASS_CLEAN=$FTP_PASSWORD" >> "$GITHUB_ENV"; fi
out go true; out server "$HOST"; out port "$PORT"; out protocol "$PROTO"; out dir "$DIR"; out security "$SEC"
echo "✓ Destino conferido: $PROTO://$HOST/$DIR (TLS: $SEC)"
