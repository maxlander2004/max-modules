import subprocess,json
base='/workspace/chats/b175e3474d031e36aca7239e'
mods=['tubi','justanime','animeav1','animeheaven','animesama','shahiid','anikoto','dramacool','dramafun','toontales','animeworld','documentaryarea']
titles=['Naruto','One Piece','Death Note','Avatar: The Last Airbender','Fullmetal Alchemist','Inception']
for m in mods:
    for t in titles:
        r=subprocess.run(['node','scratchpad/testmod.js',m,t],capture_output=True,text=True,timeout=120,cwd=base)
        line=r.stdout.strip().splitlines()[-1] if r.stdout.strip() else '{}'
        try: o=json.loads(line)
        except: o={'err':r.stdout[:80]}
        print(f"{m:14} | {t:28} | search={o.get('search')} details={str(o.get('details'))[:24]} ep={o.get('episodes')} stream={o.get('stream')} playable={o.get('playable')} err={o.get('err','')[:30]}")
