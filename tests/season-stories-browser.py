"""Exercise the actual UML routes with fixture responses and no production writes."""
import ast
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
source = ast.parse((ROOT / 'tests/player-photos-browser.py').read_text())
fixture = next(ast.literal_eval(node.value) for node in source.body if isinstance(node, ast.Assign)
               and any(isinstance(target, ast.Name) and target.id == 'fixture' for target in node.targets))
extra = r'''
const visitor=uid(96), turn=uid(90), next=uid(91), stamp='2026-12-21T18:00:00Z';
clubs.forEach(c=>c.crest_url='/assets/logo.png');
comps[0].logo_url='/assets/logo.png';
tables.profiles=[U.S.profile,{id:visitor,username:'Visitante',is_admin:true}];
matches[0].played_at=stamp;
const upcoming={id:uid(92),competition_id:lid,home_club_id:uid(7),away_club_id:cid,round:2,stage:'league',status:'pending'};
matches.push(upcoming);
tables.offers=[{id:uid(93),season_id:sid,status:'executed',buyer_club_id:cid,seller_club_id:uid(7),players_ask:[pid],players_give:[],money_give:1000000,money_ask:0,executed_at:stamp}];
tables.transactions=[];
tables.player_training=[{id:uid(94),season_id:sid,club_id:cid,applied:true,created_at:stamp,players:{name:'Bernd Leno'}}];
tables.dt_private_notes=[];
Query.prototype.insert=function(values){
  tables[this.t].push({id:uid(95),author_id:U.S.user.id,created_at:new Date().toISOString(),...values});
  return this;
};
const schedule=[
 {id:turn,kind:'league',competition_name:'Premier',stage:'league',round:1,state:'completed',matches:[matches[0]]},
 {id:next,kind:'league',competition_name:'Premier',stage:'league',round:2,state:'pending',matches:[upcoming]}
];
const prevRPC=U.client().rpc;
U.client().rpc=async(fn,args)=>{
  if(fn==='sim_turn_data')return {data:schedule,error:null};
  if(fn==='community_feed')return {data:{turns:schedule},error:null};
  if(fn==='uml_dt_profile'){
    const base={assignments:[],directed:[],simulated:[],honours:[]};
    if(args.p_user===me){
      const seasonFields={season_id:sid,season_name:season.name,season_created:stamp,season_status:'active'};
      base.assignments=[{...seasonFields,id:cid,club_id:cid,club_name:'Fulham',crest_url:'/assets/logo.png',current_manager:true}];
      base.directed=[{...matches[0],...seasonFields,club_id:cid,assignment_id:cid,competition_name:'Premier'}];
      base.simulated=[{...seasonFields,name:'Premier',total:4}];
      base.honours=[{assignment_id:cid,name:'UML Cup',award:'title',kind:'cup',logo_url:'/assets/logo.png'}];
    }
    return {data:base,error:null};
  }
  return prevRPC(fn,args);
};
'''
fixture = fixture.replace("window.addEventListener('hashchange',U.route);U.route();",
                          extra + "window.addEventListener('hashchange',U.route);U.route();")
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(ROOT)))
Thread(target=server.serve_forever, daemon=True).start()
origin = f'http://127.0.0.1:{server.server_port}'
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=['--no-sandbox'])
    for width in (1280, 390, 320):
        page = browser.new_page(viewport={'width': width, 'height': 850})
        page.set_default_timeout(6000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route('https://**/*', lambda request: request.abort())
        page.route('**/js/app.js', lambda request: request.fulfill(body=fixture, content_type='application/javascript'))
        page.goto(origin + '/#/perfil')
        page.locator('#userbox').get_by_role('link', name='Admin local', exact=True).click()
        page.get_by_role('heading', name='Admin local', exact=True).wait_for()
        assert page.get_by_role('button', name='Editar perfil').is_visible()
        assert page.get_by_text('100 %', exact=True).is_visible()
        page.get_by_label('Período').select_option('')
        assert page.get_by_text('partidos simulados').is_visible()
        page.get_by_role('button', name='Trayectoria').click()
        page.locator('#profile-career summary').click()
        assert page.get_by_text('1 partido dirigido.', exact=True).is_visible()
        page.get_by_role('button', name='Palmarés').click()
        assert page.get_by_role('heading', name='Campeón de UML Cup').is_visible()
        page.get_by_role('link', name='Mi bitácora').click()
        page.get_by_role('heading', name='Bitácora del DT').wait_for()
        page.get_by_role('button', name='Mercado', exact=True).click()
        assert page.get_by_text('Traspaso con', exact=False).is_visible()
        page.get_by_role('button', name='Gimnasio', exact=True).click()
        assert page.locator('#journal-items').get_by_text('Bernd Leno').is_visible()
        page.get_by_role('button', name='Nueva nota').click()
        page.get_by_label('Título', exact=True).fill('Antes del próximo partido')
        page.get_by_label('Nota', exact=True).fill('Ajuste privado <script>window.bad=1</script>')
        page.get_by_role('button', name='Guardar nota').click()
        page.get_by_text('Ajuste privado', exact=False).wait_for()
        assert page.evaluate('window.bad === undefined')
        page.evaluate("location.hash='#/s/'+sid+'/cronicas'")
        page.get_by_role('heading', name='Crónicas', exact=True).wait_for()
        assert page.get_by_role('heading', name='Fulham se queda con el partido').is_visible()
        page.get_by_text('Ver todos los resultados', exact=True).click()
        assert page.locator('.story-results .story-fixture img').count() == 2
        page.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.storyCopy=text}}})")
        page.get_by_role('button', name='Copiar para Discord').click()
        page.wait_for_function("window.storyCopy?.includes('Fulham 1–0 Rival')")
        page.evaluate("location.hash='#/s/'+sid+'/mi-equipo/bitacora'")
        page.get_by_text('Antes del próximo partido', exact=True).wait_for()
        page.evaluate("location.hash='#/perfil/'+visitor")
        page.get_by_role('heading', name='Visitante').wait_for()
        assert page.get_by_role('link', name='Mi bitácora').count() == 0
        assert page.get_by_role('button', name='Editar perfil').count() == 0
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), page.evaluate("[innerWidth, ...[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,12).map(e=>[e.tagName,e.className,e.getBoundingClientRect().right])]")
        assert not errors, errors
        page.close()
    browser.close()
server.shutdown()
print('PASS: Profile header, statistics, career and honours, journal filters and note, public permissions, chronicle marks and clipboard at 1280, 390 and 320 px.')
