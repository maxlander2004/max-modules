import urllib.request,sys
url=sys.argv[1]
req=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0','Accept':'*/*','Referer':'https://ww1.goojara.to/'})
try:
    with urllib.request.urlopen(req,timeout=30) as r:
        print('STATUS',r.status)
        html=r.read().decode('utf-8','replace')
except Exception as e:
    print('ERR',e)
    sys.exit(0)
open(sys.argv[2],'w').write(html)
print('LEN',len(html))
