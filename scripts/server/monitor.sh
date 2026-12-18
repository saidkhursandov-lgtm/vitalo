#!/usr/bin/env bash
# Server checks of the shop (07.12.2026, owner: «два раза в день это много — в админку, а уведомлять при сбоях»).
# Writes the result to STATUS_FILE (shown in the admin panel: Настройки → Сервер) and writes to the technical Telegram
# chat ONLY when something is wrong or a deadline is near:
#   - a new problem / a problem is gone            -> at once;
#   - a failure (🔴) that stays                    -> a reminder once a day;
#   - only a near deadline (🟠: certificate, domain, little disk space) -> a reminder once a week;
#   - everything fixed                             -> one «всё снова в порядке».
# Who runs it: the API every hour and on «Проверить сейчас» in the admin panel (ServerStatusService), and the old
# vitalo-monitor.timer (09:00, 21:00) if it is still installed. One run at a time (flock).
# By hand on the server:
#   sudo -iu vitalo /opt/vitalo/app/scripts/server/monitor.sh            -> checks, saves, notifies if needed
#   sudo -iu vitalo /opt/vitalo/app/scripts/server/monitor.sh --dry-run  -> checks and prints, saves and sends nothing
# Checks: everything of healthcheck.sh (API, database, Yandex poll, services, disk, backup on the server) plus the
# newest copy in Google Drive, the HTTPS certificate, the domain registration and the OVH server bill. Reads only.
# The message goes with the shop's bot (TELEGRAM_BOT_TOKEN) to TECH_CHAT_ID from the .env; the token is never printed.
# If the whole server is down this script cannot run: the GitHub workflow .github/workflows/uptime.yml covers that.
set -uo pipefail

APP=${APP:-/opt/vitalo/app}
ENV_FILE=${ENV_FILE:-$APP/apps/api/.env}
DOMAIN=${DOMAIN:-vitalo.uz}
GDRIVE_REMOTE=${GDRIVE_REMOTE:-gdrive:VITALO-backups}
STATE_DIR=${STATE_DIR:-/var/lib/vitalo/monitor}
CERT_BAD_DAYS=${CERT_BAD_DAYS:-14}      # certbot renews 30 days before the end: below 25 the renewal has failed
CERT_WARN_DAYS=${CERT_WARN_DAYS:-25}
DOMAIN_BAD_DAYS=${DOMAIN_BAD_DAYS:-14}
DOMAIN_WARN_DAYS=${DOMAIN_WARN_DAYS:-45}
# OVH VPS (17.12.2026): VPS-2, US$10/month, automatic renewal on the 1st of each month, charged to the card saved in
# OVH. Reminder OVH_WARN_DAYS before the 1st; an unpaid OVH bill is checked only if read-only OVH API keys are in .env.
OVH_RENEW_DAY=${OVH_RENEW_DAY:-1}
OVH_PRICE=${OVH_PRICE:-"10 \$"}
OVH_WARN_DAYS=${OVH_WARN_DAYS:-3}
OVH_API=${OVH_API:-https://ca.api.ovh.com/1.0}
OVH_BILLS_URL=${OVH_BILLS_URL:-https://console.ca.ovhcloud.com/#/customer/invoices}
DISK_WARN_GB=${DISK_WARN_GB:-10}         # healthcheck.sh says «ПЛОХО» below 2 GB
REPEAT_BAD_H=${REPEAT_BAD_H:-24}
REPEAT_WARN_H=${REPEAT_WARN_H:-168}
ADMIN_HINT=${ADMIN_HINT:-"Подробно: admin.vitalo.uz → Настройки → Сервер"}
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1

if [ "$DRY" = "0" ]; then
  mkdir -p "$STATE_DIR" || { echo "Не могу создать $STATE_DIR" >&2; exit 1; }
  exec 9>"$STATE_DIR/lock"
  flock -w 120 9 || { echo "Другая проверка ещё идёт" >&2; exit 0; }
fi

# One line per check: level<TAB>key<TAB>title<TAB>text. level: ok | warn | bad | info.
ITEMS=()
add() { ITEMS+=("$1"$'\t'"$2"$'\t'"$3"$'\t'"$4"); }
keyof() { printf '%s' "$1" | tr -d '0-9' | tr -s ' '; }
hc_title() {
  case "$1" in
    *"API"*|*"база данных"*) echo "API и база данных" ;;
    *"Яндекс"*) echo "Яндекс Маркет" ;;
    *"служба"*) echo "Службы" ;;
    *"сайт"*) echo "Сайт" ;;
    *"диск"*) echo "Диск" ;;
    *"копи"*) echo "Копия базы на сервере" ;;
    *) echo "Проверка" ;;
  esac
}

# 1. The existing check (API, database, Yandex, services, disk, backup on the server).
HC=$("$APP/scripts/server/healthcheck.sh" 2>&1); HC_RC=$?
while IFS= read -r line; do
  case "$line" in
    "ХОРОШО  "*) t=${line#ХОРОШО  }
      if [[ "$t" == "свободно на диске: "* ]]; then
        gb=$(printf '%s' "$t" | tr -dc '0-9')
        if [ "${gb:-0}" -lt "$DISK_WARN_GB" ]; then add warn disk "Диск" "мало места: свободно $gb ГБ (тревога ниже $DISK_WARN_GB ГБ) — пора чистить или расширять диск"
        else add ok disk "Диск" "$t"; fi
      else add ok "hc:$(keyof "$t")" "$(hc_title "$t")" "$t"; fi ;;
    "ПЛОХО   "*) t=${line#ПЛОХО   }; k="hc:$(keyof "$t")"; [[ "$t" == *"диске"* ]] && k=disk
      add bad "$k" "$(hc_title "$t")" "$t" ;;
    "        "*) t=$(printf '%s' "$line" | sed 's/^ *//'); add info "hc:$(keyof "$t")" "$(hc_title "$t")" "$t" ;;
  esac
done <<<"$HC"
if [ "$HC_RC" != "0" ] && ! printf '%s\n' "${ITEMS[@]}" | grep -q '^bad'; then add bad hc "Проверка" "healthcheck.sh завершился с ошибкой"; fi

# 2. Google Drive: the newest vitalo-*.tar must be younger than 26 hours.
if command -v rclone >/dev/null && rclone listremotes 2>/dev/null | grep -qx 'gdrive:'; then
  LAST=$(rclone lsf --files-only --include 'vitalo-*.tar' "$GDRIVE_REMOTE" 2>/dev/null | sort | tail -n 1)
  if [ -z "$LAST" ]; then
    add bad gdrive "Копия в Google Drive" "в Google Drive нет ни одной копии (папка ${GDRIVE_REMOTE#gdrive:})"
  else
    STAMP=${LAST#vitalo-}; STAMP=${STAMP%.tar}                       # 20261117-1711
    WHEN=$(date -d "${STAMP:0:8} ${STAMP:9:2}:${STAMP:11:2}" +%s 2>/dev/null || echo 0)
    AGE_H=$(( ($(date +%s) - WHEN) / 3600 ))
    if [ "$AGE_H" -le 26 ]; then add ok gdrive "Копия в Google Drive" "последняя копия: ${STAMP:6:2}.${STAMP:4:2} ${STAMP:9:2}:${STAMP:11:2}"
    else add bad gdrive "Копия в Google Drive" "последняя копия старше суток: ${STAMP:6:2}.${STAMP:4:2} ${STAMP:9:2}:${STAMP:11:2}"; fi
  fi
else
  add bad gdrive "Копия в Google Drive" "Google Drive не подключён (scripts/server/gdrive-setup.sh)"
fi

# 3. HTTPS certificate.
END=$(echo | timeout 10 openssl s_client -connect 127.0.0.1:443 -servername "$DOMAIN" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
if [ -n "$END" ]; then
  DAYS=$(( ($(date -d "$END" +%s) - $(date +%s)) / 86400 ))
  UNTIL=$(date -d "$END" +%d.%m.%Y)
  if [ "$DAYS" -lt "$CERT_BAD_DAYS" ]; then add bad cert "Сертификат HTTPS" "кончается через $DAYS дн. ($UNTIL): sudo certbot renew"
  elif [ "$DAYS" -lt "$CERT_WARN_DAYS" ]; then add warn cert "Сертификат HTTPS" "осталось $DAYS дн. (до $UNTIL), автопродление не сработало: sudo certbot renew"
  else add ok cert "Сертификат HTTPS" "действует до $UNTIL (ещё $DAYS дн.), продлевается сам"; fi
else
  add bad cert "Сертификат HTTPS" "не удалось прочитать сертификат HTTPS"
fi

# 4. Domain registration (Hostmaster). A whois failure is only a note: the registry is sometimes slow.
EXP=$(timeout 20 whois "$DOMAIN" 2>/dev/null | grep -i 'Expiration Date' | head -n 1 | sed 's/.*: *//')
if [ -n "$EXP" ]; then
  DDAYS=$(( ($(date -d "$EXP" +%s) - $(date +%s)) / 86400 ))
  DUNTIL=$(date -d "$EXP" +%d.%m.%Y)
  if [ "$DDAYS" -lt "$DOMAIN_BAD_DAYS" ]; then add bad domain "Домен $DOMAIN" "кончается через $DDAYS дн. ($DUNTIL) — срочно оплатить в Hostmaster"
  elif [ "$DDAYS" -lt "$DOMAIN_WARN_DAYS" ]; then add warn domain "Домен $DOMAIN" "оплачен до $DUNTIL (осталось $DDAYS дн.) — пора продлить в Hostmaster"
  else add ok domain "Домен $DOMAIN" "оплачен до $DUNTIL (ещё $DDAYS дн.)"; fi
else
  add info domain "Домен $DOMAIN" "whois не ответил, проверю в следующий раз"
fi

# 5. OVH server bill. a) the renewal date is known (the 1st), so a reminder a few days before;
# b) optional: OVH_APP_KEY / OVH_APP_SECRET / OVH_CONSUMER_KEY in .env (rights: GET /me/debtAccount only) ->
#    an unpaid OVH bill is reported. Without the keys this part is skipped silently.
envval() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d '"' | tr -d "'"; }
TODAY_D=$(date +%-d)
NEXT_RENEW=$(date -d "$(date +%Y-%m-01) +1 month" +%s)
[ "$TODAY_D" -lt "$OVH_RENEW_DAY" ] && NEXT_RENEW=$(date -d "$(date +%Y-%m-01)" +%s)
NEXT_RENEW=$((NEXT_RENEW + (OVH_RENEW_DAY - 1) * 86400))
RDAYS=$(( (NEXT_RENEW - $(date -d "$(date +%Y-%m-%d)" +%s)) / 86400 ))
RUNTIL=$(date -d "@$NEXT_RENEW" +%d.%m.%Y)
OVH_DEBT=""
OVH_AK=$(envval OVH_APP_KEY); OVH_AS=$(envval OVH_APP_SECRET); OVH_CK=$(envval OVH_CONSUMER_KEY)
if [ -n "$OVH_AK" ] && [ -n "$OVH_AS" ] && [ -n "$OVH_CK" ]; then
  URL="$OVH_API/me/debtAccount"; TS=$(date +%s)
  SIG="\$1\$$(printf '%s+%s+GET+%s++%s' "$OVH_AS" "$OVH_CK" "$URL" "$TS" | sha1sum | cut -d' ' -f1)"
  # Keys go to curl through stdin (-K -), so they are not visible in the list of processes.
  RESP=$(printf 'header = "X-Ovh-Application: %s"\nheader = "X-Ovh-Consumer: %s"\nheader = "X-Ovh-Signature: %s"\nheader = "X-Ovh-Timestamp: %s"\n' \
      "$OVH_AK" "$OVH_CK" "$SIG" "$TS" | curl -sS -m 20 -K - "$URL" 2>/dev/null)
  OVH_DEBT=$(printf '%s' "$RESP" | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try { const j = JSON.parse(s); const v = Number(j.todoAmount?.value ?? NaN) + Number(j.dueAmount?.value ?? 0);
        if (!Number.isFinite(v)) return process.stdout.write("?");
        process.stdout.write(v > 0 ? `${v.toFixed(2)} ${j.todoAmount?.currencyCode || ""}`.trim() : "0");
      } catch { process.stdout.write("?"); } });' 2>/dev/null || echo "?")
fi
if [ -n "$OVH_DEBT" ] && [ "$OVH_DEBT" != "0" ] && [ "$OVH_DEBT" != "?" ]; then
  add warn ovh "Оплата сервера OVH" "в OVH висит неоплаченный счёт на $OVH_DEBT — проверьте карту и оплатите: $OVH_BILLS_URL"
elif [ "$RDAYS" -le "$OVH_WARN_DAYS" ]; then
  add warn ovh "Оплата сервера OVH" "$RUNTIL OVH сам спишет $OVH_PRICE с карты за сервер (через $RDAYS дн.) — проверьте, что на карте есть деньги"
else
  note="автопродление, следующее списание $OVH_PRICE — $RUNTIL (через $RDAYS дн.)"
  [ "$OVH_DEBT" = "0" ] && note="$note, долгов нет"
  [ "$OVH_DEBT" = "?" ] && note="$note; OVH API не ответил"
  add ok ovh "Оплата сервера OVH" "$note"
fi

NOW_ISO=$(date -Iseconds)
PROBLEMS=$(printf '%s\n' "${ITEMS[@]}" | grep -E '^(bad|warn)' || true)
KEYS=$(printf '%s\n' "$PROBLEMS" | cut -f2 | grep -v '^$' | sort -u | tr '\n' ' ')
HAS_BAD=0; printf '%s\n' "$PROBLEMS" | grep -q '^bad' && HAS_BAD=1

problem_lines() { printf '%s\n' "$PROBLEMS" | grep -v '^$' | while IFS=$'\t' read -r lvl _ title text; do
  [ "$lvl" = bad ] && m='🔴' || m='🟠'; printf '%s %s: %s\n' "$m" "$title" "$text"; done; }

if [ "$DRY" = "1" ]; then
  printf '%s\n' "${ITEMS[@]}" | while IFS=$'\t' read -r lvl _ title text; do printf '%-5s %s: %s\n' "$lvl" "$title" "$text"; done
  exit 0
fi

# Status for the admin panel (written atomically; /var/lib/vitalo/monitor is not served by nginx).
printf '%s\n' "${ITEMS[@]}" | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const items = s.split("\n").filter(Boolean).map((l) => { const [level, key, title, text] = l.split("\t"); return { level, key, title, text }; });
    const overall = items.some((i) => i.level === "bad") ? "bad" : items.some((i) => i.level === "warn") ? "warn" : "ok";
    process.stdout.write(JSON.stringify({ checked_at: process.argv[1], overall, items }, null, 2) + "\n");
  });' "$NOW_ISO" >"$STATE_DIR/status.json.tmp" && mv -f "$STATE_DIR/status.json.tmp" "$STATE_DIR/status.json"

# Decide whether to write to the tech chat.
PREV_KEYS=$(cat "$STATE_DIR/alert_keys" 2>/dev/null || true)
PREV_AT=$(cat "$STATE_DIR/alert_at" 2>/dev/null || echo 0)
NOW_S=$(date +%s)
TEXT=""
if [ -z "$KEYS" ]; then
  [ -n "$PREV_KEYS" ] && TEXT="✅ VITALO: всё снова в порядке."$'\n'"$ADMIN_HINT"
else
  [ "$HAS_BAD" = 1 ] && REPEAT=$((REPEAT_BAD_H * 3600)) || REPEAT=$((REPEAT_WARN_H * 3600))
  if [ "$KEYS" != "$PREV_KEYS" ] || [ $((NOW_S - PREV_AT)) -ge "$REPEAT" ]; then
    [ "$HAS_BAD" = 1 ] && HEAD="VITALO: сбой на сервере" || HEAD="VITALO: скоро срок"
    TEXT="$HEAD"$'\n'"$(problem_lines)"$'\n\n'"$ADMIN_HINT"
  fi
fi
[ -z "$TEXT" ] && { echo "Проверка сохранена, сообщать нечего."; exit 0; }

TOKEN=$(grep -E '^TELEGRAM_BOT_TOKEN=' "$ENV_FILE" | cut -d= -f2-)
CHAT=$(grep -E '^TECH_CHAT_ID=' "$ENV_FILE" | cut -d= -f2-)
if [ -z "$TOKEN" ] || [ -z "$CHAT" ]; then
  printf '%s\n' "$TEXT"; echo "Не отправлено: в $ENV_FILE пусто TELEGRAM_BOT_TOKEN или TECH_CHAT_ID" >&2; exit 1
fi
# A button that opens the OVH bills page (payment itself happens on the OVH site, with the bank's confirmation).
MARKUP=""
case " $KEYS " in *" ovh "*) MARKUP='{"inline_keyboard":[[{"text":"Открыть счета OVH","url":"'"$OVH_BILLS_URL"'"}]]}' ;; esac
# The token goes to curl through stdin (-K -), so it is not visible in the list of processes.
if printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$TOKEN" |
   curl -sS -m 20 -K - --data-urlencode "chat_id=$CHAT" --data-urlencode "text=$TEXT" ${MARKUP:+--data-urlencode "reply_markup=$MARKUP"} \
     -o /dev/null -w '%{http_code}' | grep -qx 200; then
  printf '%s' "$KEYS" >"$STATE_DIR/alert_keys"; printf '%s' "$NOW_S" >"$STATE_DIR/alert_at"
  echo "Сообщение отправлено в технический чат."
else
  printf '%s\n' "$TEXT"; echo "Telegram не принял сообщение" >&2; exit 1
fi
