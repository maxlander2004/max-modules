import subprocess,json
base='/workspace/chats/b175e3474d031e36aca7239e'
mods=['meowtv','raptor','plaviohd','moviezz','yastream','movy','xstream','moviedb','alphamovies']
titles=['Inception','The Matrix','Interstellar']
for m in mods:
    for t in titles:
        r=subprocess.run(['node','scratchpad/testmod.js',m,t],capture_output=True,text=True,timeout=120,cwd=base)
        line=r.stdout.strip().splitlines()[-1] if r.stdout.strip() else '{}'
        try: o=json.loads(line)
        except: o={'err':r.stdout[:80]}
        print(f"{m:12} | {t:12} | search={o.get('search')} details={str(o.get('details'))[:20]} ep={o.get('episodes')} stream={o.get('stream')} playable={o.get('playable')} err={o.get('err','')[:40]}")
