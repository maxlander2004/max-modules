import os, subprocess, json
base='/workspace/chats/b175e3474d031e36aca7239e'
# mod dir -> (zip basename without version? use full zip name)
mapping = {
 'meowtv': 'MeowTV-1.1.3.zip',
 'raptor': 'Raptor-1.2.2.zip',
 'plaviohd': 'PlavioHD-1.2.1.zip',
 'moviezz': 'Moviezz-1.2.2.zip',
 'yastream': 'Yastream-1.2.1.zip',
 'tubi': 'Tubi-1.2.1.zip',
 'movy': 'Movy-1.2.1.zip',
 'xstream': 'XStream-1.2.1.zip',
 'justanime': 'JustAnime-1.2.1.zip',
 'animeav1': 'AnimeAV1-1.2.1.zip',
 'animeheaven': 'AnimeHeaven-1.2.1.zip',
 'animesama': 'AnimeSama-1.2.1.zip',
 'shahiid': 'ShahiidAnime-1.2.1.zip',
 'anikoto': 'Anikoto-1.2.1.zip',
 'dramacool': 'DramaCool-1.2.1.zip',
 'dramafun': 'DramaFun-1.2.1.zip',
 'moviedb': 'MovieDB-1.2.2.zip',
 'toontales': 'ToonTales-1.2.1.zip',
 'alphamovies': 'Alpha-Movies-0.2.0-beta.7.zip',
 'animeworld': 'AnimeWorld-1.0.0-beta.4.zip',
 'documentaryarea': 'DocumentaryArea-1.0.0-beta.4.zip',
}
for d,zn in mapping.items():
    moddir=os.path.join(base,'mods',d)
    zippath=os.path.join(base,'modules',zn)
    # remove if exists
    if os.path.exists(zippath):
        os.remove(zippath)
    # create zip
    subprocess.run(['zip','-q',zippath,'index.js','module.json'], cwd=moddir, check=True)
    print('created', zn, os.path.getsize(zippath))
