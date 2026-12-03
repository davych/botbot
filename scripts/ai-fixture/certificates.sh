#!/usr/bin/env bash
set -euo pipefail
umask 077

target=${1:?pass an unused directory outside the repository}
hostname=${2:-botbot-ai-fixture.test}
case "$hostname" in
  botbot-ai-fixture.test|botbot-ai-image-fixture.test) ;;
  *) printf '%s\n' 'Unknown BotBot fixture name' >&2; exit 1 ;;
esac
mkdir -- "$target"
cd -- "$target"
trap 'rm -f -- ca-key.pem server.csr server.ext ca.srl' EXIT

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 30 \
  -subj "/CN=BotBot AI fixture CA $hostname" -keyout ca-key.pem -out ca.pem \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -addext "nameConstraints=critical,permitted;DNS:$hostname"
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
  -subj "/CN=$hostname" -keyout server-key.pem -out server.csr
printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature' \
  'extendedKeyUsage=serverAuth' "subjectAltName=DNS:$hostname" > server.ext
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial -days 30 -extfile server.ext -out server.pem
openssl rand -hex 24 > model-key
chmod 644 ca.pem
