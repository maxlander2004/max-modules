import json, os
base='/workspace/chats/b175e3474d031e36aca7239e/mods'
mapping = {
 'meowtv': ('MeowTV 720p','1.1.3'),
 'raptor': ('Raptor 2160p','1.2.2'),
 'plaviohd': ('PlavioHD 2160p','1.2.1'),
 'moviezz': ('Moviezz 2160p','1.2.2'),
 'yastream': ('Yastream 480p','1.2.1'),
 'tubi': ('Tubi 1080p','1.2.1'),
 'movy': ('Movy 1080p','1.2.1'),
 'xstream': ('X-Stream 1080p','1.2.1'),
 'justanime': ('JustAnime 1080p','1.2.1'),
 'animeav1': ('AnimeAV1 720p','1.2.1'),
 'animeheaven': ('AnimeHeaven 720p','1.2.1'),
 'animesama': ('Anime-Sama 1080p','1.2.1'),
 'shahiid': ('Shahiid Anime 480p','1.2.1'),
 'anikoto': ('Anikoto 1080p','1.2.1'),
 'dramacool': ('DramaCool 1080p','1.2.1'),
 'dramafun': ('DramaFun 480p','1.2.1'),
 'moviedb': ('MovieDB 2160p','1.2.2'),
 'toontales': ('ToonTales 480p','1.2.1'),
 'alphamovies': ('Alpha Movies 2160p','0.2.0-beta.7'),
 'animeworld': ('AnimeWorld 480p','1.0.0-beta.4'),
 'documentaryarea': ('DocumentaryArea 720p','1.0.0-beta.4'),
}
for d,(name,ver) in mapping.items():
    p=os.path.join(base,d,'module.json')
    m=json.load(open(p))
    m['name']=name
    m['moduleVersion']=ver
    m['version']=ver
    json.dump(m, open(p,'w'), indent=2)
    open(p,'a').write('\n')
    print('updated', d, name, ver)