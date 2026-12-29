#!/usr/bin/env bash
# Prove the combined backend: ONE command, ONE process, ONE port
# serving API + webhook ingress + worker. Runs degraded on purpose
# (unreachable DB, no Redis) — /health must stay 200, /health/ready
# must honestly 503, unsigned One Wallet webhook must 401.
set -u
cd "$(dirname "$0")/.."
PORT="${PORT:-3100}"
export PORT
export DATABASE_URL="postgres://kevpay:kevpay@127.0.0.1:1/kevpay"
export DIRECT_DATABASE_URL="$DATABASE_URL"
export YEBECK_CALLBACK_TOKEN="proof-token-abcdefghijklmnop"
unset UPSTASH_REDIS_REST_URL UPSTASH_REDIS_REST_TOKEN

npm run build >/dev/null || exit 1
node packages/service/dist/main.js > /tmp/kevpay-combined-proof.log 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null' EXIT
for i in $(seq 1 30); do
  curl -s -o /dev/null "http://127.0.0.1:$PORT/health" && break
  sleep 1
done

echo "== boot log (service lines) =="
grep -E "KEVPAY-SERVICE|auto-migrate|worker" /tmp/kevpay-combined-proof.log | head -n 12
for path in /health /health/ready /version /v1/account /nope; do
  echo "== GET $path =="
  curl -s -w '\nHTTP %{http_code}\n' "http://127.0.0.1:$PORT$path"
  echo
done
echo "== POST /provider/onewallet/callback (unsigned) =="
curl -s -w '\nHTTP %{http_code}\n' -X POST "http://127.0.0.1:$PORT/provider/onewallet/callback" \
  -H 'content-type: application/json' -d '{"event":"payment.succeeded"}'
echo
echo "== POST /provider/yebeck/callback/<wrong-token> =="
curl -s -w '\nHTTP %{http_code}\n' -X POST "http://127.0.0.1:$PORT/provider/yebeck/callback/wrong" -d '{}'
echo
echo "== POST /provider/yebeck/callback/<token> (redis down: honest 500 so provider retries) =="
curl -s -w '\nHTTP %{http_code}\n' -X POST "http://127.0.0.1:$PORT/provider/yebeck/callback/$YEBECK_CALLBACK_TOKEN" -d '{"reference":"proof"}'
