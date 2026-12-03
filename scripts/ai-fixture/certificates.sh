#!/usr/bin/env bash
set -euo pipefail
umask 077

target=${1:?pass an unused directory outside the repository}
mkdir -- "$target"
cd -- "$target"
trap 'rm -f -- ca-key.pem server.csr server.ext ca.srl' EXIT

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 30 \
  -subj '/CN=BotBot AI fixture CA' -keyout ca-key.pem -out ca.pem \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -addext 'nameConstraints=critical,permitted;DNS:botbot-ai-fixture.test'
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc \
  -subj '/CN=botbot-ai-fixture.test' -keyout server-key.pem -out server.csr
printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature' \
  'extendedKeyUsage=serverAuth' 'subjectAltName=DNS:botbot-ai-fixture.test' > server.ext
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial -days 30 -extfile server.ext -out server.pem
openssl rand -hex 24 > model-key
chmod 644 ca.pem
