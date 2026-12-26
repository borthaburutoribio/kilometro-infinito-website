"""Baja el contenido de cada pagina de kilometroinfinito (clasificaciones) a raw/pages.
Solo baja las nuevas y las que Adrian edito en Blogger (cambia la fecha 'up')."""
import json,urllib.request,time,pathlib,sys
R=pathlib.Path(__file__).parent/'raw'
(R/'pages').mkdir(parents=True,exist_ok=True)
pg=json.load(open(R/'pages_km.json',encoding='utf8'))
ok=new=err=0
for p in pg:
    f=R/'pages'/f"{p['id']}.json"
    if f.exists():
        try:
            if json.load(open(f,encoding='utf8')).get('up')==p.get('up'): ok+=1; continue
        except Exception: pass
    u=f"https://www.blogger.com/feeds/5716268896151058205/pages/default/{p['id']}?alt=json"
    for a in range(3):
        try:
            j=json.loads(urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'Mozilla/5.0'}),timeout=90).read().decode('utf8'))
            json.dump({'t':p['t'],'d':p['d'],'u':p['u'],'up':p.get('up'),'c':j['entry']['content']['$t']},open(f,'w',encoding='utf8'),ensure_ascii=False); new+=1; print('NUEVA/EDITADA',p['u']); break
        except Exception as e:
            time.sleep(3)
            if a==2: err+=1; print('ERR',p['u'],e)
    time.sleep(.25)
print('sin cambios',ok,'bajadas',new,'errores',err)
sys.exit(1 if err else 0)
