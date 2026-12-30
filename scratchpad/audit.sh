#!/bin/bash
BASE=/workspace/chats/b175e3474d031e36aca7239e
for m in alphamovies anikoto animeav1 animeheaven animesama animeworld documentaryarea dramacool dramafun justanime meowtv moviedb moviezz movy plaviohd raptor shahiid toontales tubi xstream yastream; do
  for q in "Inception" "Avatar" "One Piece" "Naruto" "SpongeBob"; do
    out=$(timeout 90 node $BASE/scratchpad/runmod.js $m stream "$(node -e "console.log('$q')")" 2>/dev/null)
    # need an episode href; instead use flow-like: search first
    :
  done
done
echo done