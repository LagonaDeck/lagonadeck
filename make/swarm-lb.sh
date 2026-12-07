#!/bin/sh
# Charge l'API du stack Swarm et affiche, rafraîchi toutes les 2 s : la
# répartition des requêtes entre les instances de l'api-gateway, les instances
# de chaque service et les décisions de l'autoscaler. Après la charge, suit le
# retour à 1 instance.
# Usage : swarm-lb.sh <requêtes> <en parallèle>
set -u

log=$(mktemp)
events=$(mktemp)
trap 'rm -f "$log" "$events"; pkill -P $$' EXIT

# Lignes « nom nombre », triées : une barre par ligne, la plus longue fait 30 ■.
bars() {
  sort | awk '{ name[NR] = $1; n[NR] = $2; if ($2 > max) max = $2 }
    END { for (i = 1; i <= NR; i++) {
      bar = ""; for (j = 0; j < int(n[i] * 30 / max); j++) bar = bar "■"
      printf "  %-16s %6d  %s\n", name[i], n[i], bar } }'
}
count_by_instance() {
  awk -v from="$1" -v to="$2" 'NR > from && NR <= to { sub(/\r$/, "", $2); n[$2]++ }
    END { for (t in n) print t, n[t] }' "$log"
}
# Services scalés par l'autoscaler : selon leur CPU, ou à la suite d'un autre.
autoscaled() {
  for label in autoscale.max autoscale.follow; do
    docker service ls --filter "label=$label" --format "$1"
  done
}
# « 3/4 » : 3 tasks en marche pour 4 voulues.
instances() {
  autoscaled '{{.Name}} {{.Replicas}}' | sort |
    awk '{ sub(/^[^_]*_/, "", $1); split($2, r, "/"); run = r[1]; want = r[2]
      low = run < want ? run : want; high = run > want ? run : want; dots = ""
      for (i = 1; i <= high; i++) dots = dots (i <= low ? "●" : run > want ? "×" : "○")
      state = run > want ? "  " run - want " en arrêt" : run < want ? "  " want - run " en démarrage" : ""
      printf "  %-20s %s%s\n", $1, dots, state }'
}
scaled() {
  autoscaled '{{.Replicas}}' | grep -qv '^1/1$'
}

# Le cookie de session invalide fait passer chaque requête par la gateway puis
# par identity : la charge touche deux services.
seq "$1" | xargs -P "$2" -I{} curl -s -o /dev/null -D - -H 'Cookie: session=demo' \
  http://localhost:8000/api/auth/me | grep --line-buffered -i '^x-served-by' >"$log" &
load=$!

docker service logs --raw --follow --since 1s lagonadeck-swarm_autoscaler 2>/dev/null |
  while IFS= read -r line; do echo "$(date +%H:%M:%S)  $line"; done >"$events" &

start=$(date +%s)
seen=0
after=0
while kill -0 "$load" 2>/dev/null || { scaled && [ "$after" -lt 30 ]; }; do
  sleep 2
  total=$(wc -l <"$log" | tr -d ' ')
  elapsed=$(($(date +%s) - start))
  if kill -0 "$load" 2>/dev/null; then
    status="Charge en cours : $total / $1 requêtes, $((total / elapsed)) req/s"
  else
    status="Charge terminée ($total requêtes) : on attend le retour à 1 instance"
    after=$((after + 1))
  fi
  frame=$(
    echo "Démo load balancing et autoscaling (Ctrl+C pour arrêter)"
    echo
    echo "$status"
    echo
    echo "Dernières requêtes, par instance de l'api-gateway :"
    count_by_instance "$seen" "$total" | bars
    echo
    echo "Instances par service (● en marche  ○ en démarrage  × en arrêt) :"
    instances
    echo
    echo "Décisions de l'autoscaler :"
    tail -n 6 "$events" | sed 's/^/  /'
  )
  printf '\033[H\033[2J%s\n' "$frame"
  seen=$total
done

echo
echo "Terminé : $seen requêtes en $(($(date +%s) - start)) s. Par instance de l'api-gateway :"
count_by_instance 0 "$seen" | bars
