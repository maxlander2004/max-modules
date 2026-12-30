import subprocess, json, os
base='/workspace/chats/b175e3474d031e36aca7239e'
mods=['meowtv','raptor','plaviohd','moviezz','yastream','tubi','movy','xstream','justanime','animeav1','animeheaven','animesama','shahiid','anikoto','dramacool','dramafun','moviedb','toontales','alphamovies','animeworld','documentaryarea']
# titles to test: one film and one series episode per module where possible
tests={
 'meowtv':'Inception',
 'raptor':'Inception',
 'plaviohd':'Inception',
 'moviezz':'Inception',
 'yastream':'Inception',
 'tubi':'The Maze Runner',
 'movy':'Inception',
 'xstream':'Inception',
 'justanime':'Naruto',
 'animeav1':'Naruto',
 'animeheaven':'Naruto',
 'animesama':'Naruto',
 'shahiid':'Naruto',
 'anikoto':'Naruto',
 'dramacool':'Crash Landing on You',
 'dramafun':'Crash Landing on You',
 'moviedb':'Inception',
 'toontales':'Tom and Jerry',
 'alphamovies':'Inception',
 'animeworld':'Naruto',
 'documentaryarea':'Planet Earth',
}
for m in mods:
    q=tests.get(m,'one piece')
    try:
        r=subprocess.run(['node','scratchpad/flowfull3.js',m,q],capture_output=True,text=True,timeout=120,cwd=base)
        out=r.stdout.strip().splitlines()
        print('===',m,'q=',q,'===')
        for line in out:
            if line.startswith('SEARCH') or line.startswith('DETAILS') or line.startswith('EPISODES') or line.startswith('STREAMMETA') or line.startswith('FAIL'):
                print(line)
    except Exception as e:
        print('===',m,'ERR',e)
