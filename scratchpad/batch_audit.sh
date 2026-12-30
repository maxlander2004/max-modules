#!/bin/bash
BASE=/workspace/chats/b175e3474d031e36aca7239e
mods="alphamovies anikoto animeav1 animeheaven animesama animeworld documentaryarea dramacool dramafun justanime meowtv moviedb moviezz movy plaviohd raptor shahiid toontales tubi xstream yastream"
for m in $mods; do
  echo "===== $m ====="
  for q in "Inception" "Avatar" "One Piece" "Naruto" "SpongeBob" "Continuum"; do
    out=$(timeout 90 node $BASE/scratchpad/flowfull.js $m "$q" 2>&1)
    if echo "$out" | grep -q "STREAM"; then
      echo "$out" | grep -E "SEARCH|DETAILS|EPISODES|STREAM"
      break
    fi
  done
done