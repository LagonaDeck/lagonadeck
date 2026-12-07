#!/bin/sh
# Swarm ne scale pas tout seul. Toutes les INTERVAL secondes, chaque service qui
# porte le label autoscale.max passe à ⌈replicas × CPU moyen / CPU_TARGET⌉
# replicas, entre 1 et autoscale.max : la règle du HPA de Kubernetes.
# ponytail: un relevé docker stats par tour, Prometheus si les replicas oscillent.
set -eu

INTERVAL=${INTERVAL:-5}
CPU_TARGET=${CPU_TARGET:-20}
# Après un scale, la charge met quelques secondes à se répartir sur les tasks.
COOLDOWN=${COOLDOWN:-20}

while true; do
  # Une task démarrée depuis moins d'une minute (« Up 12 seconds ») boote encore
  # (Node, migrations) : son CPU n'est pas de la charge.
  started=$(docker ps --format '{{.Names}} {{.Status}}' | awk '!/second/ { printf "%s ", $1 }')
  stats=$(docker stats --no-stream --format '{{.Name}} {{.CPUPerc}}')
  now=$(date +%s)
  for name in $(docker service ls --filter label=autoscale.max --format '{{.Name}}'); do
    last=$(cat "/tmp/$name" 2>/dev/null || echo 0)
    [ $((now - last)) -lt "$COOLDOWN" ] && continue

    max=$(docker service inspect -f '{{index .Spec.Labels "autoscale.max"}}' "$name")
    replicas=$(docker service inspect -f '{{.Spec.Mode.Replicated.Replicas}}' "$name")
    cpu=$(echo "$stats" | awk -v prefix="$name." -v started="$started" '
      BEGIN { split(started, names, " "); for (i in names) up[names[i]] = 1 }
      index($1, prefix) == 1 && up[$1] { sum += $2; n++ }
      END { print n ? int(sum / n) : -1 }')
    [ "$cpu" -lt 0 ] && continue
    target=$(((replicas * cpu + CPU_TARGET - 1) / CPU_TARGET))
    [ "$target" -lt 1 ] && target=1
    [ "$target" -gt "$max" ] && target=$max
    [ "$target" -eq "$replicas" ] && continue

    echo "${name#*_} : CPU moyen ${cpu} %, ${replicas} → ${target} instances"
    docker service scale --detach "$name=$target" >/dev/null
    echo "$now" >"/tmp/$name"
  done

  # Les replicas d'une base suivent le service qui la lit : label autoscale.follow.
  for name in $(docker service ls --filter label=autoscale.follow --format '{{.Name}}'); do
    leader=$(docker service inspect -f '{{index .Spec.Labels "autoscale.follow"}}' "$name")
    want=$(docker service inspect -f '{{.Spec.Mode.Replicated.Replicas}}' "${name%%_*}_$leader")
    have=$(docker service inspect -f '{{.Spec.Mode.Replicated.Replicas}}' "$name")
    [ "$want" -eq "$have" ] && continue

    echo "${name#*_} : suit $leader, ${have} → ${want} instances"
    docker service scale --detach "$name=$want" >/dev/null
  done
  sleep "$INTERVAL"
done
