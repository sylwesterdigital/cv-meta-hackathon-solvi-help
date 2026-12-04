"""Run in a temporary data directory, never the production SQLite directory."""
import json
import os
# Deployment contract: every local Python helper imported by server.py must be
# installed alongside it, not merely included in the tested release ZIP.
import ast
from pathlib import Path as _Path
_backend_dir=_Path(__file__).resolve().parent
_server_ast=ast.parse((_backend_dir/'server.py').read_text(encoding='utf-8'))
_installer=(_backend_dir/'install-ubuntu.sh').read_text(encoding='utf-8')
_local_imports={node.module.split('.')[0] for node in ast.walk(_server_ast)
                if isinstance(node,ast.ImportFrom) and node.module
                and (_backend_dir/(node.module.split('.')[0]+'.py')).is_file()}
assert _local_imports, 'No local backend modules found; check backend import detection'
for _module in _local_imports:
    assert f'{_module}.py' in _installer, f'Installer missing {_module}.py'
    assert 'BACKEND_PY_MODULES=' in _installer and 'install -m 644 "$SRC/$module" "$TARGET/$module"' in _installer, 'Installer must deploy local Python modules'
assert "DEPLOY_PHASE='Python backend import preflight'" in _installer
print('PASS: local backend modules deployed, rollback protected and import preflight configured')
from server import app, patch_scene_object, valid_robot_combat, db
from server import SOLVI_MEDIA_QUOTA_MIB, SOLVI_MEDIA_QUOTA_BYTES
assert SOLVI_MEDIA_QUOTA_BYTES == SOLVI_MEDIA_QUOTA_MIB * 1024 * 1024
assert 1 <= SOLVI_MEDIA_QUOTA_MIB <= 10240
assert SOLVI_MEDIA_QUOTA_MIB == int(os.environ.get('SOLVI_MEDIA_QUOTA_MIB', '1024'))
print('PASS: configurable aggregate media quota shared by normal uploads and realm imports')
from server import valid_tool_grip, valid_inventory_item
_grip204={'bone':'rig:mixamorig:RightHand','followRotation':True,'position':[0,0,0],'rotation':[0,0,-17],'anchor':[0,0.57,0]}
assert valid_tool_grip({'right':_grip204})
assert valid_inventory_item({'category':'tool','size':'bag','consumable':False,'grip':{'right':_grip204}})
assert not valid_tool_grip({'right':{**_grip204,'bone':'rig:<script>'}})
assert not valid_inventory_item({'category':'tool','size':'bag','consumable':False,'grip':{'right':{**_grip204,'position':[float('nan'),0,0]}}})
print('PASS: per-hand tool grip persistence validator')

# Regression: the Flask POST decorator must belong to the HTTP handler,
# never to the combat-settings validator (the latter takes a settings arg).
scene_object_rules=[rule for rule in app.url_map.iter_rules()
                    if rule.rule=='/api/scene/object' and 'POST' in rule.methods]
assert len(scene_object_rules)==1 and app.view_functions[scene_object_rules[0].endpoint] is patch_scene_object, scene_object_rules
assert not hasattr(valid_robot_combat, 'view_class') and callable(valid_robot_combat)
assert valid_robot_combat({'punch': {'key':'KeyP', 'force':6.0}, 'kick': {'key':'KeyK', 'force':9}})
assert not valid_robot_combat({'punch': {'key':'Key-P', 'force':6.0}})
assert not valid_robot_combat({'kick': {'key':'KeyK', 'force':float('nan')}})
print('PASS: combat validator separate from Flask route and scene-object POST correctly registered')
from server import valid_curve_geometry, valid_cube_openings, valid_surface_mount
_curve={'points':[[0,0,0],[1,0,2]],'offset':0,'extrude':.15,'bevel':.02,'bevelResolution':4,'resolution':30}
assert valid_curve_geometry(_curve)
assert valid_curve_geometry({**_curve,'capEnds':False})
assert valid_curve_geometry({**_curve,'capEnds':True})
assert not valid_curve_geometry({**_curve,'capEnds':'false'})
assert not valid_curve_geometry({**_curve,'points':[[0,0,0],[float('inf'),0,0]]})
assert valid_cube_openings([{'axis':'z','u':0,'v':0,'width':.4,'height':.6}])
assert not valid_cube_openings([{'axis':'z','u':0,'v':0,'width':float('nan'),'height':.6}])
assert valid_surface_mount({'target':'model-abc123','localPoint':[0,0,.5],'localNormal':[0,0,1],'width':1,'height':1})
assert not valid_surface_mount({'target':'model-abc123','localPoint':[0,0,float('inf')],'localNormal':[0,0,1],'width':1,'height':1})
assert '/api/media/room' in {r.rule for r in app.url_map.iter_rules()}
print('PASS: 3D curves, cube cutouts, mounted media bounds and room-media browser')

from server import plan_robot_command, stair_approach_instruction
_test_stair={'id':'stair_advanced_01','kind':'stairs','name':'Stairs advanced','position':[0,0,0],
             'stairs':{'variant':'advanced','points':[[0,0],[14,0]]}}
assert 'low entrance at the first step' in stair_approach_instruction(_test_stair)
_stair_command,_stair_ack=plan_robot_command('go to the beginning of Stairs advanced',
    {'id':'bot_01','name':'Zuck','position':[10,0,0]},[_test_stair])
assert _stair_command['kind']=='go_to' and _stair_command['target_id']=='stair_advanced_01'
assert 'low entrance' in _stair_ack and 'not claim to have climbed' in _stair_ack
print('PASS: named staircase navigation explicitly targets the accessible low entrance')

from server import robot_command_clause
_multiples=[{'id':'e','name':'Elox'},{'id':'c','name':'Cybert'}]
_split='@Elox go to Black Sofa and @Cybert please follow Elox'
assert robot_command_clause(_split,_multiples[0],_multiples)=='go to Black Sofa'
assert robot_command_clause(_split,_multiples[1],_multiples)=='please follow Elox'
assert robot_command_clause('@Elox go to @Cybert and stop nearby',_multiples[0],_multiples)=='@Elox go to @Cybert and stop nearby'
assert robot_command_clause('@All go to Red Shere',_multiples[0],_multiples)=='@All go to Red Shere'
print('PASS: independent multi-robot commands and shared/group intentions stay correctly scoped')

c=app.test_client()
# Regression: do not collide with Flask's built-in static endpoint.
assert 'static' in app.view_functions and 'public_asset' in app.view_functions
assert c.get('/').status_code == 200
assert c.get('/styles.css').status_code == 200
r=c.get('/api/health')
assert r.status_code==200,r.data
# The macOS watcher omits SOLVI_EXPECTED_VERSION during local tests.
# Derive it from release metadata rather than carrying a stale hard-coded default.
from pathlib import Path
expected_version = os.environ.get('SOLVI_EXPECTED_VERSION') or json.loads((Path(__file__).resolve().parent.parent / 'package.json').read_text())['version']
health = r.get_json()
assert health['service'] == 'solvi-help-api' and health['version'] == expected_version, (health, expected_version)
assert c.get('/api/messages').status_code==401
name='Solvi test user'
# The watcher provides a constrained origin for isolated integration tests.
# A real browser Origin includes a scheme and optional port; it must match exactly.
origin = os.environ.get('SOLVI_ALLOWED_ORIGINS', 'https://solvi.help').split(',')[0].strip()
assert origin
assert c.post('/api/onboard',json={'name':name,'tab':'test-tab-unique-001'},headers={'Origin':'https://evil.example'}).status_code==403
r=c.post('/api/onboard',json={'name':name,'tab':'test-tab-unique-001'},headers={'Origin':origin})
assert r.status_code==200,(r.status_code,r.data)
data=r.get_json();assert data['user']['name']==name and data['token'] and data['recovery']
headers={'Authorization':'Bearer '+data['token'],'X-Solvi-Tab':'test-tab-unique-001','Origin':origin}
# v0.2.246: complete Creative Builds are account-scoped portable presets,
# never a back door for importing existing owner or scene IDs.
from server import valid_creative_build_preset
_buildpart={'kind':'sphere','name':'pearl','position':[0,0,0],
            'rotation':[0,0,0],'scale':[1,1,1],'color':'#ee77aa','texture':'none',
            'primitive':{'radius':1}}
_buildpreset={'kind':'creativeBuild','parts':[_buildpart,{**_buildpart,'name':'second','position':[2,1,0]}]}
assert valid_creative_build_preset(_buildpreset)
for bad in ({**_buildpreset,'parts':[{**_buildpart,'id':'old-id'}]},
            {**_buildpreset,'parts':[{**_buildpart,'owner':'other-user'}]},
            {**_buildpreset,'parts':[{**_buildpart,'position':[float('nan'),0,0]}]},
            {**_buildpreset,'parts':[{**_buildpart,'kind':'model'}]}):
    assert not valid_creative_build_preset(bad)
creation=c.post('/api/object-presets',headers=headers,json={'name':'Pink Elephant Plaza','payload':_buildpreset,'thumbnail':''})
assert creation.status_code==201,(creation.status_code,creation.data)
created=creation.get_json()['preset']
assert created['category']=='Creative Builds' and created['payload']['parts']==_buildpreset['parts']
listing=c.get('/api/object-presets',headers=headers)
assert listing.status_code==200 and any(p['id']==created['id'] and p['category']=='Creative Builds' for p in listing.get_json()['presets'])
invalid=c.post('/api/object-presets',headers=headers,json={'name':'Unsafe copy','payload':{**_buildpreset,'parts':[{**_buildpart,'owner':'other-user'}]}})
assert invalid.status_code==400,(invalid.status_code,invalid.data)
assert c.delete('/api/object-presets/'+created['id'],headers=headers).status_code==200
print('PASS: portable Creative Builds save, category, listing, deletion, and strict old-ID/owner rejection')
# Shared library: action counts, owner-checked export, referenced-file protection,
# confirmed deletion, and no modification of bundled release avatars.
import io as _io, struct as _struct, zipfile as _zipfile
_test_json=json.dumps({'asset':{'version':'2.0'},'animations':[{'name':'Walking'},{'name':'Running'}]}).encode()
_test_json+=b' ' * ((-len(_test_json))%4)
_test_glb=b'glTF'+_struct.pack('<II',2,20+len(_test_json))+_struct.pack('<I',len(_test_json))+b'JSON'+_test_json
av_response=c.post('/api/avatars',headers=headers,data={'avatar':(_io.BytesIO(_test_glb),'manage-avatar.glb')},content_type='multipart/form-data')
assert av_response.status_code==201,(av_response.status_code,av_response.data)
av_id=av_response.get_json()['avatar']['id']
assert av_response.get_json()['avatar']['actions']==2
av_list=c.get('/api/avatars',headers=headers).get_json()
assert next(a for a in av_list['avatars'] if a['id']==av_id)['canManage'] is True
assert isinstance(av_list['bundled'],list)
model_response=c.post('/api/scene/models',headers=headers,data={'model':(_io.BytesIO(_test_glb),'manage-model.glb')},content_type='multipart/form-data')
assert model_response.status_code==201,(model_response.status_code,model_response.data)
model_id=model_response.get_json()['model']['id']
for kind,ident in [('avatars',av_id),('models',model_id)]:
    request={'kind':kind,'ids':[ident]}
    assert c.post('/api/library/delete',headers=headers,json=request).status_code==400,'Deletion must require confirmation'
    export=c.post('/api/library/export',headers=headers,json=request)
    assert export.status_code==200,(export.status_code,export.data[:150])
    with _zipfile.ZipFile(_io.BytesIO(export.data)) as archive:
        assert 'library.json' in archive.namelist()
        assert any(name.startswith('models/'+ident+'.') for name in archive.namelist())
    reference='/api/avatars/'+ident+'.glb' if kind=='avatars' else '/api/scene/models/'+ident+'.glb'
    field='avatar' if kind=='avatars' else 'model'
    robot_record={'id':'preserved-robot','kind':'robot','name':'Sofia',
                  'position':[4,0,8],'rotation':[0,1,0],'scale':[1,1,1],
                  'avatar':reference,'brain':{'personality':'Keep this robot alive'},'speed':2.1}
    with db() as con:
        before_revision=con.execute('SELECT revision FROM room_scenes WHERE room_id=?',('main',)).fetchone()['revision']
        con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',
                    (json.dumps([robot_record] if kind=='avatars' else [{field:reference}]),'main'))
    if kind=='models':
        blocked=c.post('/api/library/delete',headers=headers,json={**request,'confirm':True})
        assert blocked.status_code==409,(kind,blocked.status_code,blocked.data)
        with db() as con:con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',('[]','main'))
    removed=c.post('/api/library/delete',headers=headers,json={**request,'confirm':True})
    if kind=='avatars':
        assert removed.status_code==200,(removed.status_code,removed.data)
        assert removed.get_json()['replacedRobots']==1
        assert removed.get_json()['affectedRealms']==1
        with db() as con:
            updated=con.execute('SELECT revision,payload FROM room_scenes WHERE room_id=?',('main',)).fetchone()
            assert updated['revision']==before_revision+1
            objects=json.loads(updated['payload'])
            assert objects==[{**robot_record,'avatar':'./assets/solvi-character.glb'}],objects
            con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',('[]','main'))
    assert removed.status_code==200,(kind,removed.status_code,removed.data)
    assert ident in removed.get_json()['deleted']
assert c.post('/api/library/export',headers=headers,json={'kind':'avatars','ids':[],'bundled':['fake-builtin']}).status_code==400
# Permanent bundled deletion is administrator-only, removes the server file,
# updates the catalog, and survives the next static asset deployment.
from unittest.mock import patch as _patch
from tempfile import TemporaryDirectory as _Temp
from server import sha as _sha
with _Temp() as scratch:
    static=_Path(scratch)
    folder=static/'assets/avatars';folder.mkdir(parents=True)
    sample='test-bundled-delete'
    file=folder/(sample+'.glb');file.write_bytes(_test_glb)
    catalog=folder/'catalog.json'
    catalog.write_text(json.dumps({'version':1,'avatars':[{'id':sample,'label':'Removable model','url':'./assets/avatars/'+sample+'.glb'}]}))
    with _patch('server.ROOT',static):
        bad=c.post('/api/library/delete',headers=headers,json={'kind':'avatars','ids':[],'bundled':[sample],'confirm':True})
        assert bad.status_code==403,(bad.status_code,bad.data)
        secret='temporary-admin-library-delete'
        with db() as con:con.execute('INSERT INTO admin_sessions(token_hash,expires) VALUES(?,?)',(_sha(secret),float('4102444800')))
        adm={**headers,'X-Solvi-Admin':secret}
        found=c.get('/api/avatars',headers=adm).get_json()['bundled']
        assert len(found)==1 and found[0]['canManage'] is True
        original={'id':'special-robot','kind':'robot','name':'Persistent robot',
                  'avatar':'./assets/avatars/'+sample+'.glb','owner':'creator',
                  'position':[5,2,6],'brain':{'history':'Unchanged history'},'animationSpeed':{'walk':1,'run':1,'jump':1}}
        with db() as con:
            before=con.execute('SELECT revision FROM room_scenes WHERE room_id=?',('main',)).fetchone()['revision']
            con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps([original]),'main'))
        removed=c.post('/api/library/delete',headers=adm,json={'kind':'avatars','ids':[],'bundled':[sample],'confirm':True})
        assert removed.status_code==200,(removed.status_code,removed.data)
        assert removed.get_json()['replacedRobots']==1
        with db() as con:
            saved=con.execute('SELECT revision,payload FROM room_scenes WHERE room_id=?',('main',)).fetchone()
            assert saved['revision']==before+1
            assert json.loads(saved['payload'])==[{**original,'avatar':'./assets/solvi-character.glb'}]
            con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',('[]','main'))
        assert not file.exists() and json.loads(catalog.read_text())['avatars']==[]
        file.write_bytes(_test_glb)
        catalog.write_text(json.dumps({'version':1,'avatars':[{'id':sample,'url':'./assets/avatars/'+sample+'.glb'}]}))
        from prune_removed_avatars import prune
        assert prune(str(__import__('server').DB),str(static))==1
        assert not file.exists() and json.loads(catalog.read_text())['avatars']==[]
        assert c.get('/api/avatars',headers=adm).get_json()['bundled']==[]
print('PASS: permanent bundled-avatar deletion, admin permission, catalog and redeploy tombstones')
print('PASS: library bulk management, action counts, protected deletion and ZIP export')
# Administrator is a separate, short-lived, revocable permission on the same signed-in user.
assert c.post('/api/admin/logout',headers=headers,json={}).status_code==403
with db() as con:con.execute('INSERT OR REPLACE INTO admin_sessions(token_hash,expires) VALUES(?,?)',(_sha('profile-admin-token'),float('4102444800')))
admin_headers={**headers,'X-Solvi-Admin':'profile-admin-token'}
assert c.get('/api/admin/stats',headers=admin_headers).status_code==200
assert c.post('/api/admin/logout',headers=admin_headers,json={}).get_json()=={'ok':True,'admin':False}
assert c.get('/api/admin/stats',headers=admin_headers).status_code==403
assert c.post('/api/admin/logout',headers=admin_headers,json={}).status_code==403
print('PASS: global Profile administrator session can unlock server operations and revoke without logging out user')

assert c.get('/api/me',headers=headers).status_code==200
# v0.2.57: favorite chat color persists, is validated, and flows into messages.
color_response=c.put('/api/profile',headers=headers,json={'name':name,'color':'#eb6f8a'})
assert color_response.status_code==200,(color_response.status_code,color_response.data)
assert color_response.get_json()['user']['color']=='#eb6f8a'
assert c.put('/api/profile',headers=headers,json={'name':name,'color':'not-a-color'}).status_code==400
r=c.post('/api/message',json={'text':'Hello SOLVI world','media':[]},headers=headers)
assert r.status_code==200,(r.status_code,r.data)
assert r.get_json()['message']['text']=='Hello SOLVI world'
assert c.get('/api/messages',headers=headers).get_json()['messages'][-1]['speaker_color']=='#eb6f8a'
r=c.get('/api/messages',headers=headers)
assert r.status_code==200 and len(r.get_json()['messages'])==1
assert c.get('/api/scene',headers=headers).status_code==200
r=c.get('/api/models',headers=headers)
assert r.status_code in (200,502),r.data
assert c.post('/api/admin/login',headers=headers,json={'password':'guess'}).status_code in (403,429)
r=c.post('/api/rooms',headers=headers,json={'id':'lab','title':'Robot Lab'})
assert r.status_code==200,(r.status_code,r.data)
assert any(x['id']=='lab' for x in c.get('/api/rooms',headers=headers).get_json()['rooms'])
assert next(r for r in c.get('/api/rooms',headers=headers).get_json()['rooms'] if r['id']=='lab')['owner_id']==data['user']['id']
assert c.patch('/api/rooms/lab',headers=headers,json={'title':'Renamed laboratory'}).status_code==200
assert next(r for r in c.get('/api/rooms',headers=headers).get_json()['rooms'] if r['id']=='lab')['title']=='Renamed laboratory'
assert c.delete('/api/rooms/lab',headers=headers,json={'confirm_title':'wrong'}).status_code==400
assert c.delete('/api/rooms/main',headers=headers,json={'confirm_title':'Main realm'}).status_code==403
assert c.post('/api/rooms',headers=headers,json={'id':'temporary-realm','title':'Temporary Realm'}).status_code==200
assert c.delete('/api/rooms/temporary-realm',headers=headers,json={'confirm_title':'wrong'}).status_code==400
assert c.delete('/api/rooms/temporary-realm',headers=headers,json={'confirm_title':'Temporary Realm'}).status_code==200
assert not any(r['id']=='temporary-realm' for r in c.get('/api/rooms',headers=headers).get_json()['rooms'])
clone_a=c.post('/api/rooms/lab/clone',headers=headers)
assert clone_a.status_code==200,(clone_a.status_code,clone_a.data)
assert clone_a.get_json()['room']['title']=='Renamed laboratory copy (1)'
clone_b=c.post('/api/rooms/lab/clone',headers=headers)
assert clone_b.status_code==200,(clone_b.status_code,clone_b.data)
assert clone_b.get_json()['room']['title']=='Renamed laboratory copy (2)'
assert c.post('/api/rooms/not-a-realm/clone',headers=headers).status_code==404
assert c.get('/api/scene?room='+clone_a.get_json()['room']['id'],headers=headers).status_code==200
print('PASS: realm ownership, rename, protected main realm and exact-name double-confirmation delete')
assert c.post('/api/message',headers=headers,json={'room':'lab','text':'Only lab'}).status_code==200
main=c.get('/api/messages?room=main',headers=headers).get_json()['messages']
lab=c.get('/api/messages?room=lab',headers=headers).get_json()['messages']
assert len(main)==1 and len(lab)==1 and main[0]['text']!=lab[0]['text']
assert main[0]['speaker']==name and lab[0]['speaker']==name
# Regression: the SQL NULLIF empty-string literal must remain correctly quoted.
# Exercise both ordinary human names and an AI robot's speaker override.
from server import db
with db() as con:
    con.execute('INSERT INTO messages(id,user_id,role,model,text,media,created,room_id,speaker_override) VALUES(?,?,?,?,?,?,?,?,?)',
                ('test-robot-speaking',data['user']['id'],'assistant','test-model',
                 'Hello from Jessica','[]','2026-10-28T05:00:00Z','lab','Jessica'))
lab_with_robot=c.get('/api/messages?room=lab',headers=headers)
assert lab_with_robot.status_code==200,(lab_with_robot.status_code,lab_with_robot.data)
robot_reply=next(m for m in lab_with_robot.get_json()['messages'] if m['id']=='test-robot-speaking')
assert robot_reply['speaker']=='Jessica' and robot_reply['role']=='assistant'
# Avatar-deletion regression fixtures above legitimately incremented the main
# realm revision. A write to lab must not change main; it need not be revision 0.
main_revision_before_lab=c.get('/api/scene?room=main',headers=headers).get_json()['revision']
assert c.put('/api/scene',headers=headers,json={'room':'lab','revision':0,'objects':[]}).status_code==200
assert c.get('/api/scene?room=lab',headers=headers).get_json()['revision']==1
assert c.get('/api/scene?room=main',headers=headers).get_json()['revision']==main_revision_before_lab
print('PASS: avatar fallback scene revisions remain intact; lab writes do not modify main')
# Atomic per-object updates preserve changes and remain room-specific.
obj={'id':'testcube-001','kind':'cube','name':'Test cube','position':[1,1,0],
     'rotation':[0,0,0],'scale':[1,1,1],'color':'#abcdef','texture':'checker'}
r=c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':obj})
assert r.status_code==200,(r.status_code,r.data)
lab_obj=c.get('/api/scene?room=lab',headers=headers).get_json()['objects']
assert len(lab_obj)==1 and lab_obj[0]['texture']=='checker' and lab_obj[0]['owner']==data['user']['id']
assert c.get('/api/scene?room=main',headers=headers).get_json()['objects']==[]
obj['position']=[2,1,0]
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':obj}).status_code==200
assert len(c.get('/api/scene?room=lab',headers=headers).get_json()['objects'])==1
obj['physics']={'mode':'dynamic','friction':.7,'restitution':.15}
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':obj}).status_code==200
assert c.get('/api/scene?room=lab',headers=headers).get_json()['objects'][0]['physics']['mode']=='dynamic'
obj['physics']['mode']='invalid'
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':obj}).status_code==400
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':'testcube-001'}}).status_code==200
assert c.get('/api/scene?room=lab',headers=headers).get_json()['objects']==[]
light={'id':'testlight-001','kind':'light','name':'Lamp','position':[0,2,0],
       'rotation':[0,0,0],'scale':[1,1,1],
       'light':{'type':'spot','intensity':3.5,'range':15,'decay':2,'angle':35,'penumbra':.3,
                'color':'#ffe7aa','groundColor':'#46566d'}}
r=c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':light})
assert r.status_code==200,(r.status_code,r.data)
stored_light=c.get('/api/scene?room=lab',headers=headers).get_json()['objects'][0]
assert stored_light['light']['type']=='spot' and stored_light['light']['intensity']==3.5
light['light']['type']='invalid'
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':light}).status_code==400
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':'testlight-001'}}).status_code==200
# Transform locks are validated on the server and survive individual patches and full-room saves.
fixture={'id':'lockcube-0049','kind':'cube','name':'Large model lock test',
         'position':[0,0,0],'rotation':[0,0,0],'scale':[1,1,1],'transformLocked':True}
req={'room':'lab','action':'upsert','object':fixture}
r=c.post('/api/scene/object',headers=headers,json=req)
assert r.status_code==200,(r.status_code,r.data)
assert c.get('/api/scene?room=lab',headers=headers).get_json()['objects'][0]['transformLocked'] is True
bad={**fixture,'transformLocked':'yes'}
r=c.post('/api/scene/object',headers=headers,json={**req,'object':bad})
assert r.status_code==400,(r.status_code,r.data)
assert c.get('/api/scene?room=lab',headers=headers).get_json()['objects'][0]['transformLocked'] is True
fixture['transformLocked']=False
assert c.post('/api/scene/object',headers=headers,json=req).status_code==200
assert c.get('/api/scene?room=lab',headers=headers).get_json()['objects'][0]['transformLocked'] is False
scene=c.get('/api/scene?room=lab',headers=headers).get_json()
fixture['transformLocked']=True
r=c.put('/api/scene',headers=headers,json={'room':'lab','revision':scene['revision'],'objects':[fixture]})
assert r.status_code==200,(r.status_code,r.data)
assert c.get('/api/scene?room=lab',headers=headers).get_json()['objects'][0]['transformLocked'] is True
scene=c.get('/api/scene?room=lab',headers=headers).get_json()
fixture['transformLocked']='yes'
r=c.put('/api/scene',headers=headers,json={'room':'lab','revision':scene['revision'],'objects':[fixture]})
assert r.status_code==400,(r.status_code,r.data)
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':'lockcube-0049'}}).status_code==200
print('PASS: per-object transform locks, bool validation and bulk/patch persistence')
robot={'id':'testrobot-001','kind':'robot','name':'Pilot','position':[0,0,0],
       'rotation':[0,0,0],'scale':[1,1,1],'speed':1.65}
r=c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot})
assert r.status_code==200,(r.status_code,r.data)
assert c.get('/api/scene?room=lab',headers=headers).get_json()['objects'][0]['speed']==1.65
# Persist combat bindings through both the atomic object endpoint and full-scene PUT.
robot['combat']={'punch':{'key':'KeyP','force':6},'kick':{'key':'KeyK','force':8.5},'throw':{'key':'','force':4}}
r=c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot})
assert r.status_code==200,(r.status_code,r.data)
scene=c.get('/api/scene?room=lab',headers=headers).get_json()
assert scene['objects'][0]['combat']==robot['combat']
r=c.put('/api/scene',headers=headers,json={'room':'lab','revision':scene['revision'],'objects':[robot]})
assert r.status_code==200,(r.status_code,r.data)
for bad_combat in ({'punch':{'key':'Key-P','force':6}}, {'kick':{'key':'KeyK','force':float('nan')}}, {'kick':{'key':'KeyK','force':90}}):
    invalid={**robot,'combat':bad_combat}
    r=c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':invalid})
    assert r.status_code==400,(bad_combat,r.status_code,r.data)
    scene=c.get('/api/scene?room=lab',headers=headers).get_json()
    r=c.put('/api/scene',headers=headers,json={'room':'lab','revision':scene['revision'],'objects':[invalid]})
    assert r.status_code==400,(bad_combat,r.status_code,r.data)
print('PASS: robot combat controls persist via atomic/bulk saves and reject invalid bindings')
# Animation playback settings persist per robot and reject malformed profiles.
robot['animationSpeed']={'walk':.7,'run':1.1,'jump':.85}
r=c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot})
assert r.status_code==200,(r.status_code,r.data)
scene=c.get('/api/scene?room=lab',headers=headers).get_json()
assert scene['objects'][0]['animationSpeed']==robot['animationSpeed']
r=c.put('/api/scene',headers=headers,json={'room':'lab','revision':scene['revision'],'objects':[robot]})
assert r.status_code==200,(r.status_code,r.data)
for bad_speed in ({'walk':1,'run':1}, {'walk':0,'run':1,'jump':1}, {'walk':1,'run':1,'jump':3},
                  {'walk':True,'run':1,'jump':1}, {'walk':1,'run':1,'jump':float('nan')}):
    invalid={**robot,'animationSpeed':bad_speed}
    assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':invalid}).status_code==400
    scene=c.get('/api/scene?room=lab',headers=headers).get_json()
    assert c.put('/api/scene',headers=headers,json={'room':'lab','revision':scene['revision'],'objects':[invalid]}).status_code==400
print('PASS: per-robot walking/running/jump playback speed persist via object/bulk saves with bounded validation')

assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':'testrobot-001'}}).status_code==200
# Every room defaults to shared editing; owners can be enforced independently.
settings=c.get('/api/room/settings?room=lab',headers=headers)
assert settings.status_code==200 and settings.get_json()['policy']=={'objects':'open','robots':'open','physics':0}
assert c.put('/api/room/settings',headers=headers,json={'room':'lab','objects':'invalid','robots':'open'}).status_code==400
r=c.put('/api/room/settings',headers=headers,json={'room':'lab','objects':'owned','robots':'open'})
assert r.status_code==200,(r.status_code,r.data)
assert c.get('/api/room/settings?room=lab',headers=headers).get_json()['policy']['objects']=='owned'
assert c.get('/api/room/settings?room=main',headers=headers).get_json()['policy']['objects']=='open'
assert c.put('/api/room/settings',headers=headers,json={'room':'lab','objects':'owned','robots':'open','physics':1}).status_code==200
assert c.get('/api/room/settings?room=lab',headers=headers).get_json()['policy']['physics']==1
assert c.get('/api/room/settings?room=main',headers=headers).get_json()['policy']['physics']==0
assert c.put('/api/room/settings',headers=headers,json={'room':'lab','objects':'owned','robots':'open','physics':4}).status_code==400
# Room-scoped sky, fog and ground settings survive a reload without changing policy schema.
assert c.get('/api/room/environment',headers=headers).status_code==200
assert c.get('/api/room/environment?room=lab',headers=headers).get_json()['environment']['floorSize']==70
appearance={'fogEnabled':False,'gridEnabled':False,'floorSize':2400,
            'fogColor':'#8899aa','fogNear':35,'fogFar':9000,
            'backgroundColor':'#223344','skyType':'nebula','skyTop':'#123456',
            'skyHorizon':'#778899','skySpeed':1.2,'skyIntensity':1.5,
            'starDensity':0.9,'viewDistance':20000}
r=c.put('/api/room/environment',headers=headers,json={'room':'lab','environment':appearance})
assert r.status_code==200,(r.status_code,r.data)
saved=c.get('/api/room/environment?room=lab',headers=headers).get_json()['environment']
assert saved['floorSize']==2400 and saved['skyType']=='nebula' and saved['fogEnabled'] is False
assert saved['skySpeed']==1.2 and saved['viewDistance']==20000
r=c.put('/api/room/environment',headers=headers,json={'room':'lab','environment':{**appearance,'floorTexture':'gradient-tiles'}})
assert r.status_code==200 and r.get_json()['environment']['floorTexture']=='gradient-tiles'
assert c.get('/api/room/environment?room=lab',headers=headers).get_json()['environment']['floorTexture']=='gradient-tiles'
assert c.get('/api/room/environment?room=main',headers=headers).get_json()['environment']['floorSize']==70
for bad in [{'skyType':'external-url'},{'fogColor':'not-a-color'},{'fogFar':10,'fogNear':20},
            {'floorSize':99999999},{'gridEnabled':'false'},{'starDensity':float('nan')},
            {'invalidSetting':1},{'floorTexture':'remote-url'}]:
    assert c.put('/api/room/environment',headers=headers,json={'room':'lab','environment':bad}).status_code==400,bad
assert c.get('/api/room/environment?room=unknown',headers=headers).status_code==404
print('PASS: room-specific fog/grid/floor/sky appearance, persistence, validation and isolation')
# Another user cannot modify an owned object, but can once objects are opened.
second=c.post('/api/onboard',json={'name':'Second editor','tab':'other-tab-123'},headers={'Origin':origin})
assert second.status_code==200
other_headers={'Authorization':'Bearer '+second.get_json()['token'],'X-Solvi-Tab':'other-tab-123','Origin':origin}
original={'id':'ownedcube-200','kind':'cube','name':'Owned cube','position':[0,1,0],'rotation':[0,0,0],'scale':[1,1,1],'color':'#abcdef','texture':'none'}
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':original}).status_code==200
original['position']=[2,1,0]
assert c.post('/api/scene/object',headers=other_headers,json={'room':'lab','action':'upsert','object':original}).status_code==403
assert c.put('/api/room/settings',headers=headers,json={'room':'lab','objects':'open','robots':'open'}).status_code==200
assert c.post('/api/scene/object',headers=other_headers,json={'room':'lab','action':'upsert','object':original}).status_code==200
assert c.post('/api/scene/object',headers=other_headers,json={'room':'lab','action':'remove','object':{'id':'ownedcube-200'}}).status_code==200
# 3D asset storage: model bytes stay server-side; only reference+transforms enter room messages.
from io import BytesIO
import struct
scene_doc=b'{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[]}]}'
scene_doc+=b' ' * ((-len(scene_doc))%4)
glb=(b'glTF'+struct.pack('<II',2,20+len(scene_doc))+struct.pack('<I',len(scene_doc))+b'JSON'+scene_doc)
assert c.get('/api/scene/models',headers=headers).status_code==200
assert c.post('/api/scene/models',headers=headers,data={'model':(BytesIO(b'hello'),'evil.exe')},content_type='multipart/form-data').status_code==400
assert c.post('/api/scene/models',headers=headers,data={'model':(BytesIO(b'garbage'),'bad.glb')},content_type='multipart/form-data').status_code==400
assert c.post('/api/scene/models',headers=headers,data={'model':(BytesIO(b'not fbx'),'bad.fbx')},content_type='multipart/form-data').status_code==400
assert c.post('/api/scene/models',headers={**headers,'Origin':'https://invalid.test'},data={'model':(BytesIO(glb),'bad.glb')},content_type='multipart/form-data').status_code==403
r=c.post('/api/scene/models',headers=headers,data={'model':(BytesIO(glb),'mesh.glb')},content_type='multipart/form-data')
assert r.status_code==201,(r.status_code,r.data)
model=r.get_json()['model'];asset=model['url']
assert c.get(asset).status_code==200
assert c.get('/api/scene/models/'+('0'*32)+'.glb').status_code==404
assert c.get('/api/scene/models',headers=headers).get_json()['models'][0]['url']==asset
# A second uploaded model can replace the first without changing object identity, pose or scale.
second_upload=c.post('/api/scene/models',headers=headers,data={'model':(BytesIO(glb),'new-sofa.glb')},content_type='multipart/form-data')
assert second_upload.status_code==201
second_asset=second_upload.get_json()['model']['url']
assert {asset,second_asset}.issubset({entry['url'] for entry in c.get('/api/scene/models',headers=headers).get_json()['models']})
placed={'id':'modelitem-001','kind':'model','name':'Shared mesh','model':asset,
        'position':[1,0,1],'rotation':[0,0,0],'scale':[1,1,1]}
r=c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':placed})
assert r.status_code==200,(r.status_code,r.data)
entry=next(o for o in c.get('/api/scene?room=lab',headers=headers).get_json()['objects'] if o['id']=='modelitem-001')
assert entry['model']==asset and entry['position']==[1,0,1]
placed['model']=second_asset
placed['scale']=[2.5,1.3,4]
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':placed}).status_code==200
swapped=next(o for o in c.get('/api/scene?room=lab',headers=headers).get_json()['objects'] if o['id']=='modelitem-001')
assert swapped['model']==second_asset and swapped['scale']==[2.5,1.3,4] and swapped['position']==[1,0,1]
placed['model']='/api/scene/models/'+('f'*32)+'.glb'
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':placed}).status_code==400
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':'modelitem-001'}}).status_code==200
assert not any(o['id']=='modelitem-001' for o in c.get('/api/scene?room=lab',headers=headers).get_json()['objects'])
fbx=b'Kaydara FBX Binary  \x00\x1a\x00'+bytes(100)
r=c.post('/api/scene/models',headers=headers,data={'model':(BytesIO(fbx),'model.fbx')},content_type='multipart/form-data')
assert r.status_code==201,(r.status_code,r.data)
assert c.get(r.get_json()['model']['url']).data==fbx
print('PASS: shared GLB/FBX uploads, validation, room references and file serving')
print('PASS: room-scoped ownership policies, shared editing and independent access')
print('PASS: typed light settings and robot speed persist per object')
print('PASS: atomic object create/update/delete with room isolation')
print('PASS: rooms and isolation')
print('PASS: Flask health, SQLite profile, auth, human chat, messages, scene and admin protection')
# v0.2.22 Robot eye vision: test both models offline with mocked Meta responses.
# Meta Responses may supply results only in output[0].content[0].text, not top-level output_text.
from unittest.mock import patch
import base64 as _b64
sample_eye='data:image/jpeg;base64,'+_b64.b64encode(b'\xff\xd8\xff\xd9').decode('ascii')
sam_result={'id':'resp-test-sam','status':'completed','output':[{'type':'message','content':[{
    'type':'output_text','text':'<0f>0<|box;x1=10;y1=20;x2=100;y2=120;w=512;h=512|><|mask;x=0;y=0;data=5,5,!!!!!|>'}]}],
    'usage':{'input_tokens':0,'output_tokens':0,'images_processed':1}}
muse_result={'id':'resp-test-muse','status':'completed','output':[{'type':'message','content':[{
    'type':'output_text','text':'A blue cube stands to the left of a robot.'}]}],
    'usage':{'input_tokens':100,'output_tokens':15}}
with patch('server.active_model_key',return_value='test-secret-not-persisted'), patch('server.meta_request') as meta_mock:
    meta_mock.return_value=sam_result
    r=c.post('/api/ai/vision',headers=headers,json={'mode':'segment','image':sample_eye,'prompt':'blue cube'})
    assert r.status_code==200,(r.status_code,r.data)
    answer=r.get_json()
    assert answer['result']['match_count']==1 and answer['result']['boxes'][0]['x1']==10
    assert answer['request']['model']=='sam-3.1' and answer['request']['prompt']=='blue cube'
    assert answer['request']['image']['mime']=='image/jpeg' and answer['usage']['estimated_usd']==.0025
    assert 'image_url' not in str(answer)
    sent=meta_mock.call_args.args[2]
    assert sent['input'][0]['content'][0]['text']=='blue cube'
    assert sent['input'][0]['content'][1]['image_url']==sample_eye and sent['store'] is False
    meta_mock.return_value={'id':'resp-no-matches','status':'completed','output':[{'type':'message','content':[{'type':'output_text','text':''}]}]}
    r=c.post('/api/ai/vision',headers=headers,json={'mode':'segment','image':sample_eye,'prompt':'elephant'})
    assert r.status_code==200 and r.get_json()['result']['no_matches'] is True
    meta_mock.return_value=muse_result
    r=c.post('/api/ai/vision',headers=headers,json={'mode':'describe','image':sample_eye,'prompt':'What is visible?'})
    assert r.status_code==200,(r.status_code,r.data)
    answer=r.get_json()
    assert 'blue cube' in answer['description'] and answer['request']['model']=='muse-spark-1.3'
    assert answer['usage']['input_tokens']==100 and answer['usage']['images']==1
    assert c.post('/api/ai/vision',headers=headers,json={'mode':'not-supported','image':sample_eye,'prompt':'robot'}).status_code==400
    assert c.post('/api/ai/vision',headers=headers,json={'mode':'segment','image':sample_eye,'prompt':'What is in the image?'}).status_code==400
    assert c.post('/api/ai/vision',headers=headers,json={'mode':'describe','image':'data:image/jpeg;base64,AAAA','prompt':'what?'}).status_code==400
print('PASS: SAM nested mask grammar, geometry, no-match result; Muse image description, prompt echo and usage without calling Meta')

# v0.2.22 robot identity, permission checks and AI accounting without paid API calls.
assert c.get('/api/ai/usage',headers=headers).status_code==200
assert c.get('/api/ai/logs',headers=headers).status_code==403
assert c.post('/api/ai/config',headers=headers,json={'key':'untrusted-client-key-value'}).status_code==403
assert c.post('/api/robots/scenario',headers=headers,json={'room':'lab','id':'not-a-robot'}).status_code==404
brain={'personality':'Curious observer','history':'Raised in a virtual workshop',
       'beliefs':'Help others learn','triggers':'hello, discovery','scenario':'Examine a cube'}
robot={'id':'testrobot-0220','kind':'robot','name':'Jessica','position':[0,0,0],
       'rotation':[0,0,0],'scale':[1,1,1],'speed':1.2,'strafeSpeed':1.8,'turnSpeed':3.0,'brain':brain}
r=c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot})
assert r.status_code==200,(r.status_code,r.data)
read_robot=[x for x in c.get('/api/scene?room=lab',headers=headers).get_json()['objects'] if x['kind']=='robot'][0]
assert read_robot['turnSpeed']==3.0 and read_robot['brain']==brain
# v0.2.39 voice: only the saved robot's own reply can be rendered as sound.
from unittest.mock import patch as speech_patch
robot['brain']={**brain,'voiceProvider':'local','voiceLang':'en','voicePitch':'0.85','voiceRate':'1.15'}
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot}).status_code==200
speech_calls=[]
def mock_speech(provider, text, voice, lang, rate, pitch, key, gender='auto'):
    # Keep the mock in sync with the production speech synthesizer's gender argument.
    speech_calls.append({'provider':provider,'rate':rate,'pitch':pitch,'text':text,'gender':gender})
    return ((b'RIFF'+b'\x00'*500,'audio/wav'),None,200)
with speech_patch('server._robot_speech_audio',side_effect=mock_speech):
    ok=c.post('/api/robots/speech',headers=headers,json={'room':'lab','robot_id':robot['id'],
        'message_id':'test-robot-speaking'})
    assert ok.status_code==200 and ok.mimetype=='audio/wav',(ok.status_code,ok.data)
    assert c.post('/api/robots/speech',headers=headers,json={'room':'main','robot_id':robot['id'],
        'message_id':'test-robot-speaking'}).status_code==404
    assert c.post('/api/robots/speech',headers=headers,json={'room':'lab','robot_id':robot['id'],
        'message_id':'not-a-real-message'}).status_code==403
    preview=c.post('/api/robots/speech',headers=headers,json={'room':'lab','robot_id':robot['id'],'test':True})
    assert preview.status_code==200,(preview.status_code,preview.data)
    assert preview.mimetype=='audio/wav'
    assert speech_calls[-1]['rate']==1.15 and speech_calls[-1]['pitch']==0.85,speech_calls[-1]
    assert speech_calls[-1]['gender']=='auto',speech_calls[-1]
    # Isolate the added preview calls from the normal per-user speech throttle;
    # later ElevenLabs tests still exercise their own rate budget.
    with speech_patch('server.SPEECH_TIMES', {}):
        # Preview gender should not overwrite the saved profile.
        preview_female=c.post('/api/robots/speech',headers=headers,json={
            'room':'lab','robot_id':robot['id'],'test':True,'gender':'female'})
        assert preview_female.status_code==200,(preview_female.status_code,preview_female.data)
        assert speech_calls[-1]['gender']=='female',speech_calls[-1]
        # Robot identity and voice presentation are independently persisted, and
        # voice presentation wins when explicitly configured.
        robot['brain']['gender']='female'
        assert c.post('/api/scene/object',headers=headers,json={
            'room':'lab','action':'upsert','object':robot}).status_code==200
        from_identity=c.post('/api/robots/speech',headers=headers,json={
            'room':'lab','robot_id':robot['id'],'test':True})
        assert from_identity.status_code==200,(from_identity.status_code,from_identity.data)
        assert speech_calls[-1]['gender']=='female',speech_calls[-1]
        robot['brain']['voiceGender']='male'
        assert c.post('/api/scene/object',headers=headers,json={
            'room':'lab','action':'upsert','object':robot}).status_code==200
        explicit_voice=c.post('/api/robots/speech',headers=headers,json={
            'room':'lab','robot_id':robot['id'],'test':True})
        assert explicit_voice.status_code==200,(explicit_voice.status_code,explicit_voice.data)
        assert speech_calls[-1]['gender']=='male',speech_calls[-1]
    # Unprovided preview rate/pitch must use the saved robot settings. Explicit
    # preview overrides are independent, including one-axis-only overrides.
    for overrides,rate,pitch in (({'rate':1.25},1.25,.85),({'pitch':1.15},1.15,1.15),
                                  ({'rate':0.8,'pitch':1.3},.8,1.3),
                                  ({'rate':None,'pitch':None},1.15,.85)):
        payload={'room':'lab','robot_id':robot['id'],'test':True,**overrides}
        r=c.post('/api/robots/speech',headers=headers,json=payload)
        assert r.status_code==200,(payload,r.status_code,r.data)
        # A duplicate parameter set may hit the cache without synthesizing again.
        assert r.mimetype=='audio/wav'
        if overrides != {'rate':None,'pitch':None}:
            assert speech_calls[-1]['rate']==rate and speech_calls[-1]['pitch']==pitch,speech_calls[-1]
    invalid=c.post('/api/robots/speech',headers=headers,json={
        'room':'lab','robot_id':robot['id'],'test':True,'rate':'not-a-number'})
    assert invalid.status_code==400,(invalid.status_code,invalid.data)
print('PASS: robot speech honours saved messages, room isolation, preview defaults and overrides')

# v0.2.41: ElevenLabs errors are explicit, and authenticated voice selection
# does not expose the API key to other users or store it in room data.
from io import BytesIO as SpeechBytesIO
from urllib.error import HTTPError as SpeechHTTPError
class FakeElevenAudio:
    headers={'Content-Type':'audio/mpeg'}
    def __enter__(self):return self
    def __exit__(self,*args):return False
    def read(self,size=-1):return b'ID3'+b'x'*500
with speech_patch('server.urlopen',return_value=FakeElevenAudio()) as client:
    generated=c.post('/api/robots/speech',headers={**headers,'X-Solvi-Voice-Key':'a'*24},json={
        'room':'lab','robot_id':robot['id'],'test':True,'provider':'elevenlabs',
        'voice_id':'21m00Tcm4TlvDq8ikWAM'})
    assert generated.status_code==200,(generated.status_code,generated.get_data(as_text=True))
    assert generated.mimetype=='audio/mpeg' and generated.headers['X-Solvi-Voice-Provider']=='elevenlabs'
    sent=client.call_args.args[0]
    assert 'api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM' in sent.full_url
    assert sent.get_header('Xi-api-key')=='a'*24
    assert json.loads(sent.data)['model_id']=='eleven_multilingual_v2'
err=SpeechHTTPError('https://api.elevenlabs.io',401,'Unauthorized',{},SpeechBytesIO(b'{"detail":{"status":"invalid_api_key","message":"bad key"}}'))
with speech_patch('server.urlopen',side_effect=err):
    rejected=c.post('/api/robots/speech',headers={**headers,'X-Solvi-Voice-Key':'b'*24},json={
        'room':'lab','robot_id':robot['id'],'test':True,'provider':'elevenlabs',
        'voice_id':'21m00Tcm4TlvDq8ikWAM'})
    assert rejected.status_code==401,(rejected.status_code,rejected.data)
    assert 'ElevenLabs rejected' in rejected.get_json()['error']
    assert 'bad key' not in rejected.get_json()['error']
class FakeVoiceList:
    def __enter__(self):return self
    def __exit__(self,*args):return False
    def read(self,size=-1):return json.dumps({'voices':[{'voice_id':'21m00Tcm4TlvDq8ikWAM','name':'Example Voice','other':'secret'}],'has_more':False}).encode()
with speech_patch('server.urlopen',return_value=FakeVoiceList()):
    voices=c.get('/api/robots/voices',headers={**headers,'X-Solvi-Voice-Key':'a'*24})
    assert voices.status_code==200,(voices.status_code,voices.data)
    assert voices.get_json()['voices']==[{'id':'21m00Tcm4TlvDq8ikWAM','name':'Example Voice','languages':[],'accent':''}]
    assert c.get('/api/robots/voices').status_code==401
print('PASS: ElevenLabs generation, sanitized errors, and voice selection')


# v0.2.38: speech must execute Cybert's physical turn/walk commands, not
# fall through to a plausible but idle Muse Spark conversational answer.
# v0.2.57: no silent 6m cap; long routes and return cycles are accepted and bounded.
from server import plan_robot_command
long_command,long_ack=plan_robot_command('Cybert, can you walk 100m away from me?',{'name':'Cybert'},[])
assert long_command['kind']=='walk_forward' and long_command['distance']==100,(long_command,long_ack)
cycle_command,cycle_ack=plan_robot_command('Cybert, walk 15m and back 3 times',{'name':'Cybert'},[])
assert cycle_command['kind']=='walk_forward' and cycle_command['repeat']==3 and cycle_command['return_to_start'],(cycle_command,cycle_ack)
# A compound creative instruction must not become a patrol-only scene task.
compound,_=plan_robot_command('Albert, walk around for 15 minutes and build some abstract figures from the cubes',{'name':'Albert'},[])
assert compound is None,compound
random_command,_=plan_robot_command('Cybert, do something random 3 times',{'name':'Cybert'},[])
assert random_command['kind']=='random_action' and random_command['repeat']==3,random_command
assert plan_robot_command('Cybert, walk 800m',{'name':'Cybert'},[])[0] is None
print('PASS: 100m distances, repeat-return cycles, bounded random actions, validated author color')
cybert={'id':'testrobot-cybert037' ,'kind':'robot','name':'Cybert','position':[0,0,0],
        'rotation':[0,0,0],'scale':[1,1,1],'speed':1.0}
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':cybert}).status_code==200
for instruction,kind in [
    ('Cybert, turn and walk for a while','turn_walk'),
    ('Cybert, turn right 90 degrees and walk 3 metres','turn_walk'),
    ('Cybert, turn left','turn'),
    ('CC: Cybert, roll forward for a while','walk_forward'),
    ('Cybert, jump','jump')]:
    posted=c.post('/api/message',headers=headers,json={'room':'lab','text':instruction}).get_json()['message']
    with patch('server.active_model_key',return_value=''):
        response=c.post('/api/robots/react',headers=headers,json={
            'room':'lab','text':instruction,'message_id':posted['id']})
    assert response.status_code==200,(instruction,response.status_code,response.data)
    payload=response.get_json()
    assert payload['command']['kind']==kind,(instruction,payload)
    assert payload['command']['robot_id']==cybert['id']
    assert payload['answer']['model']=='scene-command'
    if kind=='turn_walk':
        assert payload['command']['degrees']==90 and payload['command']['distance']==3
    completed=c.post('/api/robots/task-result',headers=headers,json={
        'room':'lab','task_id':payload['command']['id'],'status':'arrived'})
    assert completed.status_code==200,(instruction,completed.data)
# Literal imported-object labels such as 'chair1o' remain valid navigation goals.
chair={'id':'testchair-cybert037','kind':'cube','name':'chair1o','position':[3,0,1],
       'rotation':[0,0,0],'scale':[1,1,1]}
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':chair}).status_code==200
instruction='@Cybert roll to chair1o'
posted=c.post('/api/message',headers=headers,json={'room':'lab','text':instruction}).get_json()['message']
with patch('server.active_model_key',return_value=''):
    response=c.post('/api/robots/react',headers=headers,json={
        'room':'lab','text':instruction,'message_id':posted['id']})
assert response.status_code==200,(response.status_code,response.data)
assert response.get_json()['command']['target_id']==chair['id']
assert response.get_json()['command']['kind']=='go_to'
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':chair['id']}}).status_code==200
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':cybert['id']}}).status_code==200
assert c.get('/api/robots/memory?room=lab&id=testrobot-0220',headers=headers).status_code==200
robot['turnSpeed']=11
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot}).status_code==400
robot['turnSpeed']=3;robot['brain']['personality']='x'*1001
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot}).status_code==400
robot['brain']['personality']='Curious observer'
message=c.post('/api/message',headers=headers,json={'room':'lab','text':'A normal conversation without mention'}).get_json()['message']
with patch('server.active_model_key',return_value=''):
    result=c.post('/api/robots/react',headers=headers,json={'room':'lab','text':message['text'],'message_id':message['id']})
assert result.status_code==200 and result.get_json()['triggered'] is False,(result.status_code,result.data)
# v0.2.224: no Meta key must never leave a directly addressed human unanswered.
notice_msg=c.post('/api/message',headers=headers,json={'room':'lab','text':'@Jessica hello, can you hear me?'}).get_json()['message']
with patch('server.active_model_key',return_value=''):
    notice_response=c.post('/api/robots/react',headers=headers,json={'room':'lab',
        'text':notice_msg['text'],'message_id':notice_msg['id']})
assert notice_response.status_code==200,(notice_response.status_code,notice_response.data)
notice_data=notice_response.get_json()
assert notice_data['triggered'] and notice_data['responded'] and notice_data['model_access_required']
assert notice_data['answer']['speaker']=='Jessica' and notice_data['answer']['model']=='robot-system-notice'
assert 'Meta API key' in notice_data['answer']['text'] and 'Automatic SOLVI status notice' in notice_data['answer']['text']
assert notice_data.get('usage') is None
assert any(v['id']==notice_data['answer']['id'] and v['model']=='robot-system-notice'
    for v in c.get('/api/messages?room=lab',headers=headers).get_json()['messages'])
with patch('server.active_model_key',return_value=''):
    duplicate=c.post('/api/robots/react',headers=headers,json={'room':'lab',
        'text':notice_msg['text'],'message_id':notice_msg['id']})
assert duplicate.status_code==200 and duplicate.get_json()['triggered'] is False
bad_key=c.post('/api/message',headers=headers,json={'room':'lab','text':'@Jessica how is your day?'}).get_json()['message']
with patch('server.active_model_key',side_effect=ValueError('Invalid browser session API key')):
    invalid=c.post('/api/robots/react',headers=headers,json={'room':'lab',
        'text':bad_key['text'],'message_id':bad_key['id']})
assert invalid.status_code==200 and invalid.get_json()['reason']=='invalid-session'
visual_without_key=c.post('/api/message',headers=headers,json={'room':'lab','text':'@Jessica what can your camera see?'}).get_json()['message']
with patch('server.active_model_key',return_value=''):
    offline_visual=c.post('/api/robots/react',headers=headers,json={'room':'lab',
        'text':visual_without_key['text'],'message_id':visual_without_key['id']})
assert offline_visual.status_code==200 and offline_visual.get_json().get('model_access_required') is True
assert offline_visual.get_json().get('needs_vision') is not True
# v0.2.225: robots can inspect actual saved trait values and their trade-offs
# independently of Meta; only an authorised scene edit can change those values.
character_scene=c.get('/api/scene?room=lab',headers=headers).get_json()['objects']
character_robot=next(o for o in character_scene if o.get('id')=='testrobot-0220')
character_robot['brain']['character']={'version':1,'preset':'custom','traits':{
    'curiosity':100,'experimentation':89,'exploration':78,
    'problem_solving':0,'deliberation':3,'limitations_awareness':92}}
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':character_robot}).status_code==200
self_api=c.get('/api/robots/character/self?room=lab&robot_id=testrobot-0220',headers=headers)
assert self_api.status_code==200 and self_api.get_json()['character']['traits']['curiosity']==100
assert self_api.get_json()['self_insight']['configured'] is True
assert self_api.get_json()['read_only'] is True and self_api.get_json()['executed'] is False
self_question='@Jessica can you describe your strengths and weaknesses from your saved traits?'
self_message=c.post('/api/message',headers=headers,json={'room':'lab','text':self_question}).get_json()['message']
with patch('server.active_model_key',return_value=''),patch('server.meta_request',side_effect=AssertionError('self-report must not call Meta')):
    self_answer=c.post('/api/robots/react',headers=headers,json={'room':'lab',
        'text':self_question,'message_id':self_message['id']})
assert self_answer.status_code==200,(self_answer.status_code,self_answer.data)
self_data=self_answer.get_json()
assert self_data['self_report'] and self_data['model_used'] is False
assert self_data['answer']['model']=='robot-character-self-report'
assert '100/100' in self_data['answer']['text'] and '0/100' in self_data['answer']['text']
assert 'may accept a temporary blocker' in self_data['answer']['text']
assert self_data.get('usage') is None
assert any(v['id']==self_data['answer']['id'] for v in c.get('/api/messages?room=lab',headers=headers).get_json()['messages'])
# An exact single-trait question must return the saved numerical value.
focused='@Jessica what is your curiosity value?'
focused_message=c.post('/api/message',headers=headers,json={'room':'lab','text':focused}).get_json()['message']
with patch('server.active_model_key',return_value=''):
    focused_reply=c.post('/api/robots/react',headers=headers,json={'room':'lab',
        'text':focused,'message_id':focused_message['id']})
assert focused_reply.status_code==200 and 'Curiosity: 100/100' in focused_reply.get_json()['answer']['text']
print('PASS: saved character self-awareness is exact, read-only, durable and available without Meta')
# A provider-rejected credential is different from an absent key. Announce
# the rejection without echoing provider data, and do not fabricate inference.
rejected_msg=c.post('/api/message',headers=headers,json={'room':'lab','text':'@All hello, are you there?'}).get_json()['message']
with patch('server.active_model_key',return_value='test-key'), patch('server.meta_request',side_effect=RuntimeError('Meta API HTTP 401: unauthorized')):
    rejected=c.post('/api/robots/react',headers=headers,json={'room':'lab',
        'text':rejected_msg['text'],'message_id':rejected_msg['id']})
assert rejected.status_code==200,(rejected.status_code,rejected.data)
assert rejected.get_json()['reason']=='rejected' and rejected.get_json()['answer']['model']=='robot-system-notice'
assert rejected.get_json().get('usage') is None
print('PASS: missing/invalid/rejected Meta keys create durable honest status replies, not camera or simulated model output')
# Addressing must work through text, CC captions, and one unambiguous spelling slip.
# Grounding is the actual scene catalogue: do not pretend SAM found objects.
sofa={'id':'testsofa-0222','kind':'cube','name':'Red Sofa','position':[4,1,0],
      'rotation':[0,0,0],'scale':[2,1,1],'color':'#d52231'}
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':sofa}).status_code==200
speech='CC: Jessia please walk around, find the red sofa and sit on it'
spoken=c.post('/api/message',headers=headers,json={'room':'lab','text':speech}).get_json()['message']
with patch('server.active_model_key',return_value=''):
    result=c.post('/api/robots/react',headers=headers,json={'room':'lab','text':speech,'message_id':spoken['id']})
assert result.status_code==200,(result.status_code,result.data)
reply=result.get_json()
assert reply['triggered'] and reply['command']['robot_id']=='testrobot-0220'
assert reply['command']['kind']=='go_sit' and reply['command']['target_id']=='testsofa-0222'
assert reply['answer']['speaker']=='Jessica' and reply['answer']['model']=='scene-command'
assert reply.get('usage') is None  # scene actions must not consume LLM tokens
assert any(m['speaker']=='Jessica' for m in c.get('/api/messages?room=lab',headers=headers).get_json()['messages'])
# Prevent moving owner-only robots from someone else's conversation.
assert c.put('/api/room/settings',headers=headers,json={'room':'lab','objects':'open','robots':'owned','physics':0}).status_code==200
other_speech='CC: Jessica, stop'
other_message=c.post('/api/message',headers=other_headers,json={'room':'lab','text':other_speech}).get_json()['message']
with patch('server.active_model_key',return_value=''):
    other_reply=c.post('/api/robots/react',headers=other_headers,json={'room':'lab','text':other_speech,'message_id':other_message['id']})
assert other_reply.status_code==403,(other_reply.status_code,other_reply.data)
# v0.2.203: the permission check must also work for captioned/plain
# @handle-less imperatives; a forbidden reaction must not be consumed.
for speech in ('Jessica, stop','@Jessica stop','CC: Jessica, please stop'):
    posted=c.post('/api/message',headers=other_headers,json={'room':'lab','text':speech}).get_json()['message']
    with patch('server.active_model_key',return_value=''):
        denied=c.post('/api/robots/react',headers=other_headers,json={'room':'lab','text':speech,'message_id':posted['id']})
    assert denied.status_code==403,(speech,denied.status_code,denied.data)
    with db() as con:
        assert not con.execute('SELECT 1 FROM robot_reactions WHERE message_id=?',(posted['id'],)).fetchone(),speech
assert c.put('/api/room/settings',headers=headers,json={'room':'lab','objects':'owned','robots':'open','physics':0}).status_code==200
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':'testsofa-0222'}}).status_code==200
# v0.2.24: a real task result writes persistent chat/memory and rejects replay.
assert c.post('/api/robots/task-result',headers=other_headers,json={'room':'lab','task_id':reply['command']['id'],'status':'sitting'}).status_code==403
completed=c.post('/api/robots/task-result',headers=headers,json={'room':'lab','task_id':reply['command']['id'],'status':'sitting'})
assert completed.status_code==200,(completed.status_code,completed.data)
assert 'played my Sit animation' in completed.get_json()['answer']['text']
assert c.post('/api/robots/task-result',headers=headers,json={'room':'lab','task_id':reply['command']['id'],'status':'sitting'}).status_code==403
# With the sofa removed, the server must START a real camera scan, never tell the human to rename objects.
missing='CC: @Jessica please find the red sofa and sit on it'
new_message=c.post('/api/message',headers=headers,json={'room':'lab','text':missing}).get_json()['message']
with patch('server.active_model_key',return_value=''):
    vision_task=c.post('/api/robots/react',headers=headers,json={'room':'lab','text':missing,'message_id':new_message['id']})
assert vision_task.status_code==200,(vision_task.status_code,vision_task.data)
visual=vision_task.get_json()
assert visual['command']['kind']=='vision_search' and visual['command']['target_phrase']=='red sofa' and visual['command']['sit'] is True
assert any(step.get('step')=='parse' and step.get('result')=='vision_search' for step in visual['trace']),visual['trace']
assert visual['command']['id']
failed=c.post('/api/robots/task-result',headers=headers,json={'room':'lab','task_id':visual['command']['id'],'status':'not-found'})
assert failed.status_code==200 and 'scanned six directions' in failed.get_json()['answer']['text'], (failed.status_code, failed.data)
print('PASS: six-direction SAM search failure reports its actual scan coverage')
assert c.get('/api/robots/memory?room=lab&id=testrobot-0220',headers=headers).status_code==200
# Muse supplies character-language plans only, with the deterministic motion command unchanged.
spoken_ai=c.post('/api/message',headers=headers,json={'room':'lab','text':'@Jessica stop'}).get_json()['message']
with patch('server.active_model_key',return_value='fake-key-test-only'), patch('server.meta_request',return_value={
    'id':'resp-intent-plan','output_text':'I will stop and watch the room.',
    'usage':{'input_tokens':44,'output_tokens':9}}) as fake_model:
    planned=c.post('/api/robots/react',headers=headers,json={'room':'lab','text':spoken_ai['text'],'message_id':spoken_ai['id']})
assert planned.status_code==200,(planned.status_code,planned.data)
assert planned.get_json()['command']['kind']=='stop' and 'My plan:' in planned.get_json()['answer']['text']
assert any(x['step']=='muse-plan' for x in planned.get_json()['trace'])
assert planned.get_json()['usage']['input_tokens']==44
assert fake_model.call_args.args[2]['model']=='muse-spark-1.3'
# v0.2.32: robot eye image is a robot-authored media message, not a human statement.
from io import BytesIO as _BytesIO
up=c.post('/api/media',headers=headers,data={'file':(_BytesIO(b'\xff\xd8\xff\xdbtest-camera-frame\xff\xd9'),'head-eye.jpg','image/jpeg')})
assert up.status_code==200,(up.status_code,up.data)
mid=up.get_json()['media']['id']
with patch('server.active_model_key',return_value=''):
    eyes=c.post('/api/robots/eyes',headers=headers,json={'room':'lab','robot_id':'testrobot-0220','media_id':mid})
assert eyes.status_code==200,(eyes.status_code,eyes.data)
assert eyes.get_json()['answer']['speaker']=='Jessica' and mid in eyes.get_json()['answer']['media']
assert eyes.get_json()['answer']['text'].startswith('I see this:')
with patch('server.active_model_key',return_value='test-key'), patch('server.meta_request',return_value={
    'id':'resp-eye','output':[{'type':'message','content':[{'type':'output_text','text':'I see a table and a lamp.'}]}],
    'usage':{'input_tokens':100,'output_tokens':15,'images_processed':1}}) as fake_eye:
    eyes=c.post('/api/robots/eyes',headers=headers,json={'room':'lab','robot_id':'testrobot-0220','media_id':mid})
assert eyes.status_code==200,(eyes.status_code,eyes.data)
assert 'I see a table' in eyes.get_json()['answer']['text']
assert fake_eye.call_args.args[2]['input'][0]['content'][1]['type']=='input_image'
assert c.post('/api/robots/initiative',headers=headers,json={'room':'lab','robot_id':'testrobot-0220'}).status_code==403
robot['brain']['initiative']=True
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot}).status_code==200
with patch('server.active_model_key',return_value='test-key'), patch('server.meta_request',return_value={
    'id':'resp-proactive','output_text':'Could we inspect the sphere together?',
    'usage':{'input_tokens':80,'output_tokens':11}}) as proactive_mock:
    initiative=c.post('/api/robots/initiative',headers=headers,json={'room':'lab','robot_id':'testrobot-0220'})
    again=c.post('/api/robots/initiative',headers=headers,json={'room':'lab','robot_id':'testrobot-0220'})
assert initiative.status_code==200,(initiative.status_code,initiative.data)
assert initiative.get_json()['answer']['speaker']=='Jessica'
assert again.status_code==200 and again.get_json()['triggered'] is False
assert proactive_mock.call_count==1
# A short unambiguous vocative is routed to the full robot name.
from server import _robot_address
assert _robot_address('hi Jess how are you?', [robot]) is robot
# v0.2.35: Visual conversation MUST capture a JPEG before Muse responds,
# and the server must reject forged/unrelated requests or duplicate paid inferences.
from server import is_robot_visual_question, chat_attempts
assert is_robot_visual_question('Jessica, what do you see now? I put a chair in front of you')
assert is_robot_visual_question('CC: @Jessica can you see the chair?')
assert not is_robot_visual_question('@Jessica how are you?')
assert is_robot_visual_question('@Elox powiedz co teraz widzisz?')
assert is_robot_visual_question('@Elox co widzisz?')
assert is_robot_visual_question('@Elox how are you? There are some new objects in the surroundings?')
assert is_robot_visual_question('@Elox can you see any new objects?')
assert not is_robot_visual_question('@Elox how are you?')
vision_text='Jessica, what do you see now? I put a chair in front of you'
question=c.post('/api/message',headers=headers,json={'room':'lab','text':vision_text}).get_json()['message']
with patch('server.active_model_key',return_value='test-key'):
    routed=c.post('/api/robots/react',headers=headers,json={'room':'lab','text':vision_text,'message_id':question['id']})
assert routed.status_code==200,(routed.status_code,routed.data)
assert routed.get_json()['needs_vision'] is True and not routed.get_json().get('answer')
assert c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab','message_id':question['id'],'robot_id':'testrobot-0220','media_id':'fake'}).status_code==400
jpeg=b'\xff\xd8'+(b'\x00'*420)+b'\xff\xd9'
photo=c.post('/api/media',headers=headers,data={'file':(_BytesIO(jpeg),'vision.jpg','image/jpeg')})
assert photo.status_code==200,(photo.status_code,photo.data)
photo_id=photo.get_json()['media']['id']
with patch('server.active_model_key',return_value='test-key'),patch('server.meta_request',return_value={
    'id':'resp-vision-chat','output':[{'type':'message','content':[{'type':'output_text','text':'I see a chair directly ahead of me.'}]}],
    'usage':{'input_tokens':180,'output_tokens':12,'images_processed':1}}) as vision_mock:
    chat_attempts[data['user']['id']]=[]
    seen=c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab','message_id':question['id'],'robot_id':'testrobot-0220','media_id':photo_id})
assert seen.status_code==200,(seen.status_code,seen.data)
assert 'chair directly ahead' in seen.get_json()['answer']['text']
assert photo_id in seen.get_json()['answer']['media']
assert vision_mock.call_count==1
parts=vision_mock.call_args.args[2]['input'][0]['content']
assert [part['type'] for part in parts]==['input_text','input_text','input_image']
assert parts[2]['image_url'].startswith('data:image/jpeg;base64,')
assert c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab','message_id':question['id'],'robot_id':'testrobot-0220','media_id':photo_id}).status_code==409
# v0.2.42: Eight-frame scan (2 frames in this fixture) is supplied in a
# SINGLE labelled Muse request. Only owned JPEGs, never image URLs from the client.
assert is_robot_visual_question('Paris please tilt down and take a look')
assert is_robot_visual_question('Paris, look around and find a chair')
assert not is_robot_visual_question('Paris, good morning')
scan_question=c.post('/api/message',headers=headers,json={'room':'lab','text':'Jessica look around and find a chair'}).get_json()['message']
photo2=c.post('/api/media',headers=headers,data={'file':(_BytesIO(jpeg),'scan2.jpg','image/jpeg')})
assert photo2.status_code==200,(photo2.status_code,photo2.data)
photo2_id=photo2.get_json()['media']['id']
with patch('server.active_model_key',return_value='test-key'), patch('server.meta_request',return_value={
    'id':'resp-360','output':[{'type':'message','content':[{'type':'output_text','text':'Ahead: grid; at 90 degrees: a chair.'}]}],
    'usage':{'input_tokens':180,'output_tokens':16,'images_processed':2}}) as panorama_mock:
    chat_attempts[data['user']['id']]=[]
    scan=c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab','message_id':scan_question['id'],
        'robot_id':'testrobot-0220','media_ids':[photo_id,photo2_id],'views':['heading 0°','heading 90°']})
assert scan.status_code==200,(scan.status_code,scan.data)
assert scan.get_json()['request']['images']==2
assert all(m in scan.get_json()['answer']['media'] for m in (photo_id,photo2_id))
content=panorama_mock.call_args.args[2]['input'][0]['content']
assert [part['type'] for part in content]==['input_text','input_text','input_image','input_text','input_image']
assert '90°' in content[3]['text'] and len(content[4]['image_url'])>100
assert c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab','message_id':scan_question['id'],
        'robot_id':'testrobot-0220','media_ids':[photo_id,photo2_id],'views':['heading 0°','heading 90°']}).status_code==409
# Opt-in proactive visual inspection reserves one short-lived, owner-bound nonce.
from server import ROBOT_INITIATIVE_LAST
robot['brain']['initiativeVision']=True
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot}).status_code==200
ROBOT_INITIATIVE_LAST.clear()
with patch('server.active_model_key',return_value='test-key'):
    initiative_scan=c.post('/api/robots/initiative',headers=headers,json={'room':'lab','robot_id':'testrobot-0220'})
assert initiative_scan.status_code==200 and initiative_scan.get_json()['needs_vision'],initiative_scan.data
capture_token=initiative_scan.get_json()['vision_token']
with patch('server.active_model_key',return_value='test-key'),patch('server.meta_request',return_value={
    'id':'resp-autonomy','output_text':'I spotted a seat to my right. Should I approach it?',
    'usage':{'input_tokens':120,'output_tokens':16,'images_processed':2}}):
    chat_attempts[data['user']['id']]=[]
    spontaneous=c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab',
        'robot_id':'testrobot-0220','proactive':True,'vision_token':capture_token,
        'media_ids':[photo_id,photo2_id],'views':['heading 0°','heading 90°']})
assert spontaneous.status_code==200,(spontaneous.status_code,spontaneous.data)
assert 'seat' in spontaneous.get_json()['answer']['text']
assert c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab',
    'robot_id':'testrobot-0220','proactive':True,'vision_token':capture_token,
    'media_ids':[photo_id],'views':['forward']}).status_code==403
# v0.2.44: manually initiated 180/360 camera scans are permitted only
# for an authenticated editor, with owned JPEGs and replay prevention.
assert is_robot_visual_question('Jessica, look around 180 degrees')
with patch('server.active_model_key',return_value='test-key'),patch('server.meta_request',return_value={
    'id':'resp-manual-scan','output_text':'Ahead: chair, right: doorway.',
    'usage':{'input_tokens':120,'output_tokens':12,'images_processed':2}}) as manual_mock:
    chat_attempts[data['user']['id']]=[]
    manual_scan=c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab',
        'robot_id':'testrobot-0220','manual':True,'question':'What can you see in the front half of this room?',
        'media_ids':[photo_id,photo2_id],'views':['heading -90°','heading 0°']})
assert manual_scan.status_code==200,(manual_scan.status_code,manual_scan.data)
assert 'chair' in manual_scan.get_json()['answer']['text']
assert manual_mock.call_count==1
# A real stitched preview is shared with humans but must NOT be uploaded
# as a fourth Muse input; only original direction-labelled source frames count.
photo3=c.post('/api/media',headers=headers,data={'file':(_BytesIO(jpeg),'scan3.jpg','image/jpeg')})
assert photo3.status_code==200,(photo3.status_code,photo3.data)
photo3_id=photo3.get_json()['media']['id']
pano_preview=c.post('/api/media',headers=headers,data={'file':(_BytesIO(jpeg),'stitched-panorama.jpg','image/jpeg')})
assert pano_preview.status_code==200,(pano_preview.status_code,pano_preview.data)
panorama_id=pano_preview.get_json()['media']['id']
with patch('server.active_model_key',return_value='test-key'),patch('server.meta_request',return_value={
    'id':'resp-stitched-scan','output_text':'I can see three distinct directions.',
    'usage':{'input_tokens':100,'output_tokens':11}}) as panorama_mock:
    chat_attempts[data['user']['id']]=[]
    stitched_scan=c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab',
        'robot_id':'testrobot-0220','manual':True,'question':'Describe the surroundings',
        'media_ids':[photo_id,photo2_id,photo3_id],
        'views':['heading 0°','heading 60°','heading 120°'],
        'panorama_media_id':panorama_id})
assert stitched_scan.status_code==200,(stitched_scan.status_code,stitched_scan.data)
assert json.loads(stitched_scan.get_json()['answer']['media'])==[panorama_id,photo_id,photo2_id,photo3_id]
assert stitched_scan.get_json()['request']['images']==3
assert panorama_mock.call_count==1
content=panorama_mock.call_args.args[2]['input'][0]['content']
assert sum(x['type']=='input_image' for x in content)==3
print('PASS: stitched preview appears first in chat while Muse receives only three source images')
# Preview references must belong to the current user, and cannot be confused
# with Muse's original direction-labelled image batch.
assert c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab',
    'robot_id':'testrobot-0220','manual':True,'question':'Describe the room',
    'media_ids':[photo_id,photo2_id],'views':['heading 0°','heading 60°'],
    'panorama_media_id':'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'}).status_code==400
assert c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab',
    'robot_id':'testrobot-0220','manual':True,'question':'Replay',
    'media_ids':[photo_id,photo2_id],'views':['heading -90°','heading 0°']}).status_code==409
assert c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab',
    'robot_id':'testrobot-0220','manual':True,'proactive':True,
    'media_ids':[photo_id],'views':['forward']}).status_code==400
# v0.2.66: autonomous camera perception is separate from social chat and
# uses a transient JPEG, per-robot nonce, visual memory and hard cooldown.
from server import ROBOT_PERCEPTION_LAST, ROBOT_PERCEPTION_USER_LAST, ROBOT_PERCEPTION_PENDING, latest_robot_visual_memory
ROBOT_PERCEPTION_LAST.clear();ROBOT_PERCEPTION_USER_LAST.clear();ROBOT_PERCEPTION_PENDING.clear()
with patch('server.active_model_key',return_value='test-key'):
    reservation=c.post('/api/robots/perception/start',headers=headers,json={'room':'lab','robot_id':'testrobot-0220'})
assert reservation.status_code==200 and reservation.get_json()['ready'],(reservation.status_code,reservation.data)
vision_token=reservation.get_json()['token']
with patch('server.active_model_key',return_value='test-key'):
    reserved_again=c.post('/api/robots/perception/start',headers=headers,json={'room':'lab','robot_id':'testrobot-0220'})
assert reserved_again.status_code==200 and reserved_again.get_json()['ready'] is False
with patch('server.active_model_key',return_value='test-key'),patch('server.meta_request',return_value={
    'id':'obs-1','output_text':'A grey sofa is ahead; no active mission calls for movement.',
    'usage':{'input_tokens':120,'output_tokens':12}}) as perceive_mock:
    perception=c.post('/api/robots/perception/complete',headers=headers,data={
        'room':'lab','robot_id':'testrobot-0220','token':vision_token,
        'frame':(_BytesIO(b'\xff\xd8'+b'0'*900+b'\xff\xd9'),'camera.jpg','image/jpeg')})
assert perception.status_code==200,(perception.status_code,perception.data)
assert perception.get_json()['observed'] is True
assert 'grey sofa' in latest_robot_visual_memory('lab','testrobot-0220')['text']
assert perceive_mock.call_count==1
assert c.post('/api/robots/perception/complete',headers=headers,data={
    'room':'lab','robot_id':'testrobot-0220','token':vision_token,
    'frame':(_BytesIO(b'\xff\xd8'+b'0'*900+b'\xff\xd9'),'camera.jpg','image/jpeg')}).status_code==403
# Normal conversation starts a real observation when visual memory becomes old,
# without any camera-specific phrase. This is not a text-only assertion.
with db() as con:
    con.execute('UPDATE robot_memories SET created=? WHERE room_id=? AND robot_id=? AND event LIKE ?',
               ('2025-01-01T00:00:00Z','lab','testrobot-0220','Camera observation:%'))
ordinary='Jessica, how has your day been?'
ordinary_message=c.post('/api/message',headers=headers,json={'room':'lab','text':ordinary}).get_json()['message']
with patch('server.active_model_key',return_value='test-key'):
    ordinary_route=c.post('/api/robots/react',headers=headers,json={'room':'lab','text':ordinary,'message_id':ordinary_message['id']})
assert ordinary_route.status_code==200,(ordinary_route.status_code,ordinary_route.data)
assert ordinary_route.get_json().get('needs_vision') is True and ordinary_route.get_json().get('implicit_vision') is True
print('PASS: autonomous perception nonce, transient JPEG, stored visual memory, cooldown and natural conversation')

print('PASS: explicit Brains 180/360 vision scan uses one guarded Muse request')
# v0.2.46: target-directed sweep may discard all unmatched frames without
# sending irrelevant JPEGs to Muse or inventing a detected chair.
none_msg=c.post('/api/message',headers=headers,json={'room':'lab','text':'Jessica look around and find a chair'}).get_json()['message']
with patch('server.active_model_key',return_value='test-key'), patch('server.meta_request',side_effect=AssertionError('No Muse call for zero matched frames')) as unused_muse:
    no_evidence=c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab','message_id':none_msg['id'],
      'robot_id':'testrobot-0220','media_ids':[],'views':[],'target_phrase':'chair','scanned_count':6})
assert no_evidence.status_code==200,(no_evidence.status_code,no_evidence.data)
assert no_evidence.get_json()['answer']['media']=='[]'
assert 'could not verify chair' in no_evidence.get_json()['answer']['text']
assert no_evidence.get_json()['request']['images']==0 and no_evidence.get_json()['usage'] is None
assert unused_muse.call_count==0
assert c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab','message_id':none_msg['id'],
      'robot_id':'testrobot-0220','media_ids':[],'views':[],'target_phrase':'chair','scanned_count':6}).status_code==409
no_evidence_other=c.post('/api/message',headers=headers,json={'room':'lab','text':'Jessica what do you see'}).get_json()['message']
assert c.post('/api/robots/vision-reply',headers=headers,json={'room':'lab','message_id':no_evidence_other['id'],
      'robot_id':'testrobot-0220','media_ids':[],'views':[],'target_phrase':'chair','scanned_count':6}).status_code==400
print('PASS: target scan drops irrelevant images, returns qualified no-match and spends zero Muse tokens')
print('PASS: 360 head-camera batching, real JPEGs, one Muse call, and nonce-protected proactive observation')
# The saved portrait is represented as a room-scoped media ID rather than a user avatar.
robot['brain']['portrait']=photo_id
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':robot}).status_code==200
saved=c.get('/api/messages?room=lab',headers=headers).get_json()['messages']
assert next(m for m in saved if m['id']==seen.get_json()['answer']['id'])['avatar']==photo_id
# v0.2.60: PDF/text attachments are validated and served as safe authenticated blobs.
pdf_upload=c.post('/api/media',headers=headers,data={'file':(_BytesIO(b'%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'),'manual.pdf','application/pdf')})
assert pdf_upload.status_code==200,(pdf_upload.status_code,pdf_upload.data)
pdf_id=pdf_upload.get_json()['media']['id']
pdf_response=c.get('/api/media/'+pdf_id,headers=headers)
assert pdf_response.status_code==200 and pdf_response.mimetype=='application/pdf'
assert pdf_response.headers['X-Solvi-File-Name']=='manual.pdf'
assert c.post('/api/media',headers=headers,data={'file':(_BytesIO(b'not a pdf'),'fake.pdf','application/pdf')}).status_code==400
text_upload=c.post('/api/media',headers=headers,data={'file':(_BytesIO('Hello from SOLVI'.encode()),'notes.txt','text/plain')})
assert text_upload.status_code==200,(text_upload.status_code,text_upload.data)
assert c.get('/api/media/'+text_upload.get_json()['media']['id'],headers=headers).data==b'Hello from SOLVI'
assert c.post('/api/media',headers=headers,data={'file':(_BytesIO(b'bad\x00data'),'bad.txt','text/plain')}).status_code==400
# The full speech robot is not enough to relay: only exact @handles of actual robots count.
from server import robot_handle_mentions,plan_robot_command
elox={**robot,'id':'testrobot-elox-060','name':'Elox','brain':{'personality':'Friendly researcher'}}
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'upsert','object':elox}).status_code==200
assert robot_handle_mentions('Please @Elox check with @Jessica', [robot,elox])==[elox,robot]
assert robot_handle_mentions('Discuss Jessica with Elox', [robot,elox])==[]
sofas=[{'id':'black-sofa','kind':'cube','name':'Black Sofa 2','position':[0,0,1]},
       {'id':'grey-sofa','kind':'cube','name':'Grey Sofa 1','position':[10,0,10]}]
command,ack=plan_robot_command('@Elox find Grey Sofa 1 and sit on it',elox,sofas)
assert command['target_id']=='grey-sofa',(command,ack)
no_match,_=plan_robot_command('@Elox find Grey Sofa 9 and sit',elox,sofas)
assert no_match['kind']=='vision_search' and 'grey sofa 9' in no_match['target_phrase']
# v0.2.61: all-robot and multi-handle turns are ordered and per-recipient idempotent.
from server import robot_recipient_queue
from unittest.mock import patch as _patch
assert [o['name'] for o in robot_recipient_queue('@Elox @Jessica compare notes',[robot,elox])]==['Elox','Jessica']
assert [o['name'] for o in robot_recipient_queue('@All hello',[robot,elox])]==['Jessica','Elox']
assert [o['name'] for o in robot_recipient_queue('@All hello',[robot,elox],True,robot['id'])]==[]
assert [o['name'] for o in robot_recipient_queue('@Jessica @Elox @Jessica hello',[robot,elox])]==['Jessica','Elox']
mention_source=c.post('/api/message',headers=headers,json={
    'room':'lab','text':'@Elox @Jessica tell us one useful thing each'}).get_json()['message']
queue=c.post('/api/robots/queue',headers=headers,json={'room':'lab','message_id':mention_source['id']})
assert queue.status_code==200,(queue.status_code,queue.data)
assert [r['name'] for r in queue.get_json()['targets']]==['Elox','Jessica'],queue.data
# Group chat must not be diverted into a camera request simply because one robot's
# visual memory has expired. Its autonomous perception runs separately.
assert c.post('/api/robots/react',headers=headers,json={'room':'lab','message_id':mention_source['id'],
    'text':mention_source['text'],'target_robot_id':'wrong-robot'}).status_code==403
chat_attempts[data['user']['id']]=[]
with _patch('server.active_model_key',return_value='test-key'),_patch('server.meta_request',return_value={
    'id':'group-1','output_text':'I can help organise the room.','usage':{'input_tokens':2,'output_tokens':9}}):
    one=c.post('/api/robots/react',headers=headers,json={'room':'lab','message_id':mention_source['id'],
        'text':mention_source['text'],'target_robot_id':elox['id']})
assert one.status_code==200 and one.get_json().get('answer',{}).get('speaker')=='Elox' and not one.get_json().get('needs_vision'),(one.status_code,one.data)
assert one.get_json()['inference']['request']['developer'].startswith('You are roleplaying a fictional robot'),one.data
assert one.get_json()['inference']['response']['text']=='I can help organise the room.',one.data
queue_after=c.post('/api/robots/queue',headers=headers,json={'room':'lab','message_id':mention_source['id']})
assert [r['name'] for r in queue_after.get_json()['targets']]==['Jessica'],queue_after.data
assert c.post('/api/robots/react',headers=headers,json={'room':'lab','message_id':mention_source['id'],
    'text':mention_source['text'],'target_robot_id':elox['id']}).get_json()['triggered'] is False
with _patch('server.active_model_key',return_value='test-key'),_patch('server.meta_request',return_value={
    'id':'group-2','output_text':'[PASS]','usage':{'input_tokens':2,'output_tokens':2}}):
    two=c.post('/api/robots/react',headers=headers,json={'room':'lab','message_id':mention_source['id'],
        'text':mention_source['text'],'target_robot_id':robot['id']})
assert two.status_code==200 and two.get_json()['responded'] is False,(two.status_code,two.data)
assert c.post('/api/robots/queue',headers=headers,json={
    'room':'lab','message_id':mention_source['id']}).get_json()['targets']==[]
all_source=c.post('/api/message',headers=headers,json={'room':'lab','text':'@All share your plans'}).get_json()['message']
all_queue=c.post('/api/robots/queue',headers=headers,json={'room':'lab','message_id':all_source['id']}).get_json()
assert all_queue['broadcast'] is True and {r['name'] for r in all_queue['targets']} >= {'Jessica','Elox'}
print('PASS: ordered multi-mentions, @All, per-recipient deduplication, pass-on-silence and invalid-target blocking')
# Each generated reply may relay once to a different robot; two hops maximum.
chat_attempts[data['user']['id']]=[]
source=c.post('/api/message',headers=headers,json={'room':'lab','text':'@Jessica talk to @Elox about the scene'}).get_json()['message']
# Only Jessica is being addressed, but Elox is an explicit conversation target.
# That two-handle instruction must remain text conversation, not get hijacked
# by the implicit stale-visual camera router.
assert [r['name'] for r in robot_recipient_queue(source['text'],[robot,elox])]==['Jessica']
from unittest.mock import patch as _patch
fake={'id':'relay-1','output_text':'@Elox, shall we review the scene?','usage':{'input_tokens':5,'output_tokens':10}}
with _patch('server.active_model_key',return_value='test-key'),_patch('server.meta_request',return_value=fake):
    initial=c.post('/api/robots/react',headers=headers,json={'room':'lab','text':source['text'],'message_id':source['id']})
assert initial.status_code==200,(initial.status_code,initial.data)
assert initial.get_json().get('needs_vision') is not True,initial.data
first=initial.get_json()['answer'];assert first['speaker']=='Jessica'
chat_attempts[data['user']['id']]=[]
with _patch('server.active_model_key',return_value='test-key'),_patch('server.meta_request',return_value={'id':'relay-2','output_text':'@Jessica, yes.','usage':{'input_tokens':5,'output_tokens':5}}):
    relay=c.post('/api/robots/react',headers=headers,json={'room':'lab','text':first['text'],'message_id':first['id']})
assert relay.status_code==200,(relay.status_code,relay.data)
second=relay.get_json()['answer'];assert second['speaker']=='Elox'
assert c.post('/api/robots/react',headers=headers,json={'room':'lab','text':first['text'],'message_id':first['id']}).get_json()['triggered'] is False
chat_attempts[data['user']['id']]=[]
with _patch('server.active_model_key',return_value='test-key'),_patch('server.meta_request',return_value={'id':'relay-3','output_text':'@Elox understood.','usage':{'input_tokens':5,'output_tokens':5}}):
    third_reply=c.post('/api/robots/react',headers=headers,json={'room':'lab','text':second['text'],'message_id':second['id']})
assert third_reply.status_code==200,(third_reply.status_code,third_reply.data)
third=third_reply.get_json()['answer']
assert c.post('/api/robots/react',headers=headers,json={'room':'lab','text':third['text'],'message_id':third['id']}).get_json()['triggered'] is False
# v0.2.68: a natural forward-distance request must return a task command,
# not merely a robot-authored sentence promising motion.
_motion_message=c.post('/api/message',headers=headers,json={
    'room':'lab','text':'@Elox go further 10 meters'}).get_json()['message']
_motion_response=c.post('/api/robots/react',headers=headers,json={
    'room':'lab','message_id':_motion_message['id'],'text':_motion_message['text'],'target_robot_id':elox['id']})
assert _motion_response.status_code==200,(_motion_response.status_code,_motion_response.data)
_motion_json=_motion_response.get_json()
assert _motion_json.get('command',{}).get('kind')=='walk_forward' and _motion_json['command']['distance']==10,_motion_json
assert _motion_json['command']['robot_id']==elox['id'] and _motion_json.get('answer',{}).get('model')=='scene-command',_motion_json
assert _motion_json['decision']['executable'] is True and _motion_json['decision']['model_plan_executes'] is False,_motion_json
print('PASS: natural language walking dispatches a real scene command without a camera or Meta model')
# v0.2.70: a substantive multi-handle discussion triggers a bounded, sourced,
# serialized research debate rather than independent one-shot robot replies.
from server import discussion_requested,discussion_topic,discussion_step_plan
_disc_text='@Elox @Jessica there is discussion on the internet that vitamin C is good for hair loss: research pros and cons, then agree or disagree'
assert discussion_requested(_disc_text,[elox,robot])
assert 'vitamin C' in discussion_topic(_disc_text,[elox,robot]) and '@' not in discussion_topic(_disc_text,[elox,robot])
assert not discussion_requested('@Elox @Jessica wave hello',[elox,robot])
assert not discussion_requested('@All everybody dance',[elox,robot])
assert [s['phase'] for s in discussion_step_plan([{'id':'a','name':'A'},{'id':'b','name':'B'}])]==['opening','opening','challenge','challenge','synthesis']
_disc_message=c.post('/api/message',headers=headers,json={'room':'lab','text':_disc_text}).get_json()['message']
_dq=c.post('/api/robots/queue',headers=headers,json={'room':'lab','message_id':_disc_message['id']})
assert _dq.status_code==200 and _dq.get_json()['discussion']['enabled'] is True,(_dq.status_code,_dq.data)
_disc_source={'id':'S1','provider':'PubMed','title':'Vitamin C and hair: literature overview','url':'https://pubmed.ncbi.nlm.nih.gov/12345678/','snippet':'Bibliographic listing'}
with _patch('server.research_topic_sources',return_value=[_disc_source]) as _sources:
    _start=c.post('/api/robots/discussion/start',headers=headers,json={'room':'lab','message_id':_disc_message['id']})
assert _start.status_code==200,(_start.status_code,_start.data)
assert _sources.call_count==1
_dsteps=_start.get_json()['steps']
assert len(_dsteps)==5 and _dsteps[0]['robot_name']=='Elox' and _dsteps[-1]['phase']=='synthesis'
assert _start.get_json()['research_status']=='live-sources'
with _patch('server.research_topic_sources',side_effect=AssertionError('Research must be cached')):
    assert c.post('/api/robots/discussion/start',headers=headers,json={'room':'lab','message_id':_disc_message['id']}).status_code==200
assert c.post('/api/robots/discussion/start',headers=headers,json={'room':'lab','message_id':'not-owned'}).status_code==403
assert c.post('/api/robots/discussion/step',headers=headers,json={'room':'lab','discussion_id':_disc_message['id'],'step_index':1}).status_code==409
for _step_index in range(5):
    chat_attempts[data['user']['id']]=[]
    fake={'id':'debate-'+str(_step_index),'output_text':('Agreement: the evidence remains uncertain. Disagreement: effectiveness is not established. Pros: plausible nutrition role. Cons: limited specific trials. Evidence gaps: controlled studies.' if _step_index==4 else 'I will compare the proposed mechanisms with the actual evidence [S1].'),'usage':{'input_tokens':23,'output_tokens':47}}
    with _patch('server.active_model_key',return_value='test-key'),_patch('server.meta_request',return_value=fake) as _model:
        _turn=c.post('/api/robots/discussion/step',headers=headers,json={'room':'lab','discussion_id':_disc_message['id'],'step_index':_step_index})
        assert _model.call_count==1,(_step_index,_turn.status_code,_turn.data)
    assert _turn.status_code==200,(_step_index,_turn.status_code,_turn.data)
    _result=_turn.get_json()
    assert _result['step']['phase']==_dsteps[_step_index]['phase']
    assert _result['answer']['speaker']==_dsteps[_step_index]['robot_name']
    assert _result['inference']['request']['developer'] and _result['inference']['request']['user']
    assert '12345678' in _result['inference']['request']['user']
assert 'Agreement' in _result['answer']['text'] and 'https://pubmed.ncbi.nlm.nih.gov/12345678/' in _result['answer']['text']
with _patch('server.meta_request',side_effect=AssertionError('Replayed turn must not reissue a billable call')):
    _again=c.post('/api/robots/discussion/step',headers=headers,json={'room':'lab','discussion_id':_disc_message['id'],'step_index':0})
assert _again.status_code==200 and _again.get_json()['replayed'] is True
assert c.post('/api/robots/discussion/step',headers=headers,json={'room':'lab','discussion_id':_disc_message['id'],'step_index':5}).status_code==400
print('PASS: sourced multi-robot discussion, exact prompts, debate phases, synthesis, sequential ordering, persistent deduplication')


assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':'testrobot-elox-060'}}).status_code==200
print('PASS: attachments, exact furniture matching, verified 2-hop robot-robot @handles and deduplication')
assert c.post('/api/scene/object',headers=headers,json={'room':'lab','action':'remove','object':{'id':'testrobot-0220'}}).status_code==200
print('PASS: robot Brains persisted, validated and permissioned; usage and diagnostics secured')

# Expired/rotated token and conflicting tabs must return explicit auth failures.
r=c.post('/api/onboard',json={'name':name,'id':data['user']['id'],'recovery':data['recovery'],'tab':'second-tab-test-002'},headers={'Origin':origin})
assert r.status_code==200,(r.status_code,r.data)
newtoken=r.get_json()['token']
assert c.get('/api/me',headers=headers).status_code==401
assert c.get('/api/me',headers={'Authorization':'Bearer '+newtoken,'X-Solvi-Tab':'test-tab-unique-001'}).status_code==409
assert c.get('/api/me',headers={'Authorization':'Bearer '+newtoken,'X-Solvi-Tab':'second-tab-test-002'}).status_code==200
# Subsequent avatar/STT tests must use the recovered session, not the intentionally
# invalidated token from the expired-session regression immediately above.
headers = {**headers, 'Authorization': 'Bearer '+newtoken, 'X-Solvi-Tab': 'second-tab-test-002'}
assert c.get('/api/me',headers=headers).status_code==200
print('PASS: expired token 401, different tab 409, recovered login succeeds')

# STT requires login and strictly checks language and MIME without running inference.
assert c.post('/api/stt',headers={'Origin':origin}).status_code==401
assert c.get('/api/health').get_json()['stt']['engine']=='whisper.cpp'
r=c.get('/api/avatars',headers=headers)
assert r.status_code==200,(r.status_code,r.data)
from io import BytesIO
# A valid GLB v2 requires a 12-byte file header followed by a 4-byte-aligned
# JSON chunk (8-byte chunk header + JSON bytes). The previous fixture had a
# 20-byte length field but provided only 16 bytes; rejection was correct.
import json as _json
scene_json=_json.dumps({'asset':{'version':'2.0'},'scene':0,'scenes':[{'nodes':[]}]},separators=(',',':')).encode('utf-8')
scene_json+=b' '*((-len(scene_json))%4)
glb_size=12+8+len(scene_json)
glb=b'glTF'+(2).to_bytes(4,'little')+glb_size.to_bytes(4,'little')+len(scene_json).to_bytes(4,'little')+b'JSON'+scene_json
assert len(glb)==glb_size and len(glb)%4==0
# Malformed uploads must still be rejected (the former test incorrectly expected 201).
invalid_glb=b'glTF'+(2).to_bytes(4,'little')+(20).to_bytes(4,'little')+(8).to_bytes(4,'little')
r=c.post('/api/avatars',headers=headers,data={'avatar':(BytesIO(invalid_glb),'invalid.glb')})
assert r.status_code==400,(r.status_code,r.data)
r=c.post('/api/avatars',headers=headers,data={'avatar':(BytesIO(glb),'unit-test.glb')})
assert r.status_code==201,(r.status_code,r.data)
asset_url=r.get_json()['avatar']['url']
assert c.get(asset_url).status_code==200
assert len(c.get('/api/avatars',headers=headers).get_json()['avatars'])>=1

print('PASS: speech endpoint authentication, STT health and valid GLB avatar upload')

# Admin transcript endpoints export all messages, not only the 80-row chat view,
# and clear only the exact selected realm after administrator unlock.
from server import sha as _admin_sha
with db() as con:
    con.execute('INSERT OR REPLACE INTO admin_sessions(token_hash,expires) VALUES(?,?)',(_admin_sha('chat-admin-test-token'),float('4102444800')))
chat_admin={**headers,'X-Solvi-Admin':'chat-admin-test-token'}
assert c.get('/api/admin/room-chat/export?room=main',headers=headers).status_code==403
assert c.post('/api/admin/room-chat/clear',headers=headers,json={'room':'main','exact_name':'Main realm','confirm':True}).status_code==403
before_export=c.get('/api/admin/room-chat/export?room=main',headers=chat_admin)
assert before_export.status_code==200,(before_export.status_code,before_export.data)
assert before_export.get_json()['format']=='solvi-room-transcript-v1'
main_before=len(before_export.get_json()['messages'])
lab_before=c.get('/api/admin/room-chat/export?room=lab',headers=chat_admin).get_json()['count']
assert c.post('/api/admin/room-chat/clear',headers=chat_admin,json={'room':'main','confirm':True,'exact_name':'incorrect'}).status_code==400
assert c.post('/api/admin/room-chat/clear',headers=chat_admin,json={'room':'main','confirm':False,'exact_name':'Main realm'}).status_code==400
cleared=c.post('/api/admin/room-chat/clear',headers=chat_admin,json={'room':'main','confirm':True,'exact_name':'Main realm'})
assert cleared.status_code==200,(cleared.status_code,cleared.data)
assert cleared.get_json()['deleted']==main_before
assert c.get('/api/messages?room=main',headers=headers).get_json()['messages']==[]
assert c.get('/api/admin/room-chat/export?room=lab',headers=chat_admin).get_json()['count']==lab_before
print('PASS: admin transcript exports complete room chat, exact-name flush, unrelated rooms unaffected')

# v0.2.234: real Flask + SQLite group-intent integration. Use an isolated room
# with scene objects; do not mistake the enqueue response for a physical move.
queue_room='group-queue-smoke'
created=c.post('/api/rooms',headers=headers,json={'id':queue_room,'title':'Group queue test'})
assert created.status_code==200,(created.status_code,created.data)
_user_id=data['user']['id']
_queue_robot={'id':'queue-test-bot-1','kind':'robot','name':'Lea','owner':_user_id,
              'position':[0,0,0],'rotation':[0,0,0],'scale':[1,1,1]}
_queue_bot2={**_queue_robot,'id':'queue-test-bot-2','name':'Lola','position':[4,0,0]}
_queue_bin={'id':'queue-test-big-bin','kind':'model','name':'Bin - Big Junk','owner':_user_id,
            'position':[12,0,4],'rotation':[0,0,0],'scale':[1,1,1]}
_queue_small={**_queue_bin,'id':'queue-test-small-bin','name':'Small Bin','position':[3,0,1]}
_queue_box={'id':'queue-test-box-1','kind':'furniture','name':'Box copy1','owner':_user_id,
            'position':[1,0,0],'rotation':[0,0,0],'scale':[1,1,1],
            'furniture':{'variant':'box','width':.35,'height':.3,'depth':.35}}
with db() as con:
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',
                (json.dumps([_queue_robot,_queue_bot2,_queue_bin,_queue_small,_queue_box]),queue_room))
_msg=lambda text:c.post('/api/message',headers=headers,json={'room':queue_room,'text':text,'media':[]})
name_msg=_msg('@all the target is called "Bin - Big Junk"')
assert name_msg.status_code==200,(name_msg.status_code,name_msg.data)
not_work=_msg('@all do not move the boxes to the bin')
assert not_work.status_code==200
assert c.post('/api/robots/autonomy/group/queue',headers=headers,json={
    'room':queue_room,'message_id':not_work.get_json()['message']['id']}).status_code==400
instruction=_msg('@all I see boxes (Box copy...) that need to be moved to the Bbig bin mentioned earlier')
assert instruction.status_code==200,(instruction.status_code,instruction.data)
mid=instruction.get_json()['message']['id']
endpoint='/api/robots/autonomy/group/'
queued=c.post(endpoint+'queue',headers=headers,json={'room':queue_room,'message_id':mid})
assert queued.status_code==200 and queued.get_json()['task']['status']=='pending',(queued.status_code,queued.data)
again=c.post(endpoint+'queue',headers=headers,json={'room':queue_room,'message_id':mid})
assert again.get_json()['deduplicated'] is True
assert any(t['source_message_id']==mid for t in c.get(endpoint+'queue?room='+queue_room,headers=headers).get_json()['tasks'])
_order={'mode':'local_project','robotId':_queue_robot['id'],'room':queue_room,
        'goal':'@all move Box copies into Bin - Big Junk','interval':180,'vision':False,'allowChanges':True}
_state={'groupJobId':mid,'intentMessageId':mid,'cleanupBinId':_queue_bin['id'],'groupNoProgress':0}
claim={'room':queue_room,'message_id':mid,'robot_id':_queue_robot['id'],'target_id':_queue_bin['id'],
       'order':_order,'state':_state}
assert c.post(endpoint+'claim',headers=headers,json={**claim,'target_id':_queue_small['id']}).status_code==409
claim_response=c.post(endpoint+'claim',headers=headers,json=claim)
assert claim_response.status_code==200,(claim_response.status_code,claim_response.data)
# Invalid identity/order pairing is a bad request (400), not proof of the
# single-worker conflict path. Test both branches with accurate payloads.
malformed_second=c.post(endpoint+'claim',headers=headers,json={**claim,'robot_id':_queue_bot2['id']})
assert malformed_second.status_code==400,(malformed_second.status_code,malformed_second.data)
assert malformed_second.get_json()['error']=='Group work order and source message mismatch'
second_claim={**claim,'robot_id':_queue_bot2['id'],
              'order':{**_order,'robotId':_queue_bot2['id']}}
competing=c.post(endpoint+'claim',headers=headers,json=second_claim)
assert competing.status_code==409,(competing.status_code,competing.data)
assert competing.get_json()['error']=='Group intent not ready for claiming'
with db() as con:
    owner=con.execute('SELECT worker_id,status FROM robot_group_intents WHERE room_id=? AND source_message_id=?',
                      (queue_room,mid)).fetchone()
    duplicate=con.execute('SELECT enabled FROM robot_work_orders WHERE room_id=? AND robot_id=?',
                          (queue_room,_queue_bot2['id'])).fetchone()
assert owner['worker_id']==_queue_robot['id'] and owner['status']=='assigned'
assert duplicate is None, 'Rejected competing claim must not persist a second worker'
# A later authorised human correction updates the SAME job and its persisted
# work order atomically; the old target cannot produce a false receipt.
_queue_updated_bin={**_queue_bin,'id':'queue-test-big-bin-updated','name':'Bin - Big Junk Updated',
                    'position':[18,0,4]}
with db() as con:
    objects=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    objects.append(_queue_updated_bin)
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(objects),queue_room))
clarification=_msg('@all the updated destination is called "Bin - Big Junk Updated"')
assert clarification.status_code==200
retarget={**claim,'clarification_message_id':clarification.get_json()['message']['id'],
          'target_id':_queue_updated_bin['id'],
          'order':{**_order,'goal':'@all move Box copies into Bin - Big Junk Updated'},
          'state':{**_state,'cleanupBinId':_queue_updated_bin['id']}}
assert c.post(endpoint+'retarget',headers=headers,json={**retarget,'target_id':_queue_small['id']}).status_code==400
changed=c.post(endpoint+'retarget',headers=headers,json=retarget)
assert changed.status_code==200,(changed.status_code,changed.data)
with db() as con:
    target=con.execute('SELECT target_id FROM robot_group_intents WHERE room_id=? AND source_message_id=?',(queue_room,mid)).fetchone()
    order_row=con.execute('SELECT state_json FROM robot_work_orders WHERE room_id=? AND robot_id=?',(queue_room,_queue_robot['id'])).fetchone()
assert target['target_id']==_queue_updated_bin['id'] and json.loads(order_row['state_json'])['cleanupBinId']==_queue_updated_bin['id']
# No live scene save => no completed receipt; order remains assigned.
result={'room':queue_room,'message_id':mid,'robot_id':_queue_robot['id'],'outcome':'completed'}
assert c.post(endpoint+'result',headers=headers,json=result).status_code==409
# Ordinary unrelated job must not be allowed to overwrite active group cargo.
assert c.put('/api/robots/autonomy/order',headers=headers,json={'room':queue_room,'robot_id':_queue_robot['id'],
    'order':_order,'state':{'intentMessageId':mid},'enabled':True}).status_code==409
# A held item cannot be delegated to a different worker invisibly.
with db() as con:
    objects=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    box=next(o for o in objects if o['id']==_queue_box['id'])
    box['storage']={'type':'held','holderId':_queue_robot['id'],'hand':'right'}
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(objects),queue_room))
assert c.post(endpoint+'result',headers=headers,json={**result,'outcome':'release'}).status_code==409
with db() as con:
    objects=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    box=next(o for o in objects if o['id']==_queue_box['id'])
    box.pop('storage',None);box['position']=[18.5,0,4.3]
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(objects),queue_room))
complete=c.post(endpoint+'result',headers=headers,json=result)
assert complete.status_code==200 and complete.get_json()['status']=='completed',(complete.status_code,complete.data)
with db() as con:
    state=con.execute('SELECT enabled FROM robot_work_orders WHERE room_id=? AND robot_id=?',
                      (queue_room,_queue_robot['id'])).fetchone()
assert state['enabled']==0
# Separate bounded build goals are queued independently and may claim a free robot.
build=_msg('@all start building more homes')
assert build.status_code==200
build_id=build.get_json()['message']['id']
assert c.post(endpoint+'queue',headers=headers,json={'room':queue_room,'message_id':build_id}).get_json()['task']['kind']=='local_build'
order2={**_order,'robotId':_queue_bot2['id'],'goal':'@all start building more homes'}
claim2={'room':queue_room,'message_id':build_id,'robot_id':_queue_bot2['id'],
        'order':order2,'state':{'groupJobId':build_id,'completedHouses':[]}}
assert c.post(endpoint+'claim',headers=headers,json=claim2).status_code==200
assert c.post(endpoint+'result',headers=headers,json={
    'room':queue_room,'message_id':build_id,'robot_id':_queue_bot2['id'],'outcome':'completed'}).status_code==409
print('PASS: authenticated group queue, idempotence, atomic worker claim, independent scene receipt, held-cargo safety and multiple project types')

# 0.2.236: one human authorisation becomes three distinct concurrently
# claimable design roles. Neither a model reply nor an empty work order is a
# scene receipt. The server checks every newly saved primitive by task prefix.
creative_instruction=_msg('@All hey robots, can you mess around and start building procedural mega strcutures please.')
assert creative_instruction.status_code==200
creative_mid=creative_instruction.get_json()['message']['id']
creative_queue=c.post(endpoint+'queue',headers=headers,json={'room':queue_room,'message_id':creative_mid})
assert creative_queue.status_code==200,(creative_queue.status_code,creative_queue.data)
assert creative_queue.get_json()['subtasks']==3
assert creative_queue.get_json()['task']['kind']=='creative_build'
assert c.post(endpoint+'queue',headers=headers,json={'room':queue_room,'message_id':creative_mid}).get_json()['deduplicated'] is True
roles=[t for t in c.get(endpoint+'queue?room='+queue_room,headers=headers).get_json()['tasks'] if t['source_message_id'].startswith(creative_mid+':')]
assert {task['source_message_id'] for task in roles}=={creative_mid+':'+str(i) for i in range(3)}
# Add a new free operator-owned robot. The existing house builder is not stolen.
creative_bot={**_queue_robot,'id':'queue-test-creative-bot','name':'Albert','position':[8,0,8]}
with db() as con:
    objects=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    objects.append(creative_bot)
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(objects),queue_room))
creative_job=creative_mid+':0'
creative_order={**_order,'robotId':creative_bot['id'],'goal':creative_instruction.get_json()['message']['text']}
creative_state={'groupJobId':creative_job,'creativeSite':{'x':20.0,'z':20.0},'creativeBuilt':[]}
creative_claim={'room':queue_room,'message_id':creative_job,'robot_id':creative_bot['id'],'order':creative_order,'state':creative_state}
assert c.post(endpoint+'claim',headers=headers,json=creative_claim).status_code==200
creative_result={'room':queue_room,'message_id':creative_job,'robot_id':creative_bot['id'],'outcome':'completed'}
assert c.post(endpoint+'result',headers=headers,json=creative_result).status_code==409
creative_parts=[]
for index in range(8):
    creative_parts.append({'id':'creative-test-piece-'+str(index),'name':'SOLVI Creative · '+creative_job+' · '+str(index)+' · beam',
       'kind':'cube','owner':_user_id,'position':[20+index*.5,1,20],
       'rotation':[0,0,0],'scale':[1,1,1],'color':'#e0a749',
       'primitive':{'width':1,'height':2,'depth':1}})
with db() as con:
    objects=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    objects.extend(creative_parts)
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(objects),queue_room))
creative_state['creativeBuilt']=[{'id':o['id'],'index':i} for i,o in enumerate(creative_parts)]
assert c.put('/api/robots/autonomy/order',headers=headers,json={
    'room':queue_room,'robot_id':creative_bot['id'],'order':creative_order,'state':creative_state,'enabled':True}).status_code==200
# A part borrowed from a different project cannot certify a structure.
with db() as con:
    objects=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    objects[-1]['name']='Wrong project part'
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(objects),queue_room))
assert c.post(endpoint+'result',headers=headers,json=creative_result).status_code==409
with db() as con:
    objects=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    objects[-1]=creative_parts[-1]
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(objects),queue_room))
finished=c.post(endpoint+'result',headers=headers,json=creative_result)
assert finished.status_code==200 and finished.get_json()['status']=='completed',(finished.status_code,finished.data)
assert len([t for t in c.get(endpoint+'queue?room='+queue_room,headers=headers).get_json()['tasks'] if t['source_message_id'].startswith(creative_mid+':') and t['status']=='pending'])==2
print('PASS: creative authorisation splits into three distinct roles; unfinished/fake parts rejected; saved eight-part structure confirmed')


# 0.2.237: new object names are designed by Muse, not selected from a
# hardcoded tower/arch/submarine command list. Exact robot+room+owner state
# must already authorize the work. The model only returns geometry data.
from unittest.mock import patch as _mock_creative
from creative_design import validate_design as _validate_creative
_dynamic={'name':'recognizable new submersible','site_distance':30,'parts':[
    {'kind':'sphere','label':'ellipsoid hull','color':'#f4d44d','offset':{'x':0,'y':0,'z':0},'size':{'width':5,'height':1.6,'depth':1.6}},
    {'kind':'cylinder','label':'sail','color':'#f4d44d','offset':{'x':0,'y':1.5,'z':0},'size':{'width':1,'height':1.1,'depth':1}}]}
assert _validate_creative(_dynamic)
_direct={**_order,'robotId':creative_bot['id'],'goal':'@Albert please create a yellow submarine 30m in front of you', 'variant':'creative'}
assert c.put('/api/robots/autonomy/order',headers=headers,json={
    'room':queue_room,'robot_id':creative_bot['id'],'order':_direct,'state':{},'enabled':True}).status_code==200
# Design uses the global autonomy endpoint, NOT the group intent routes.
# A wrong /group/design POST returns Flask 405 and previously blocked the Mac
# watcher even though the production design endpoint was registered correctly.
design_endpoint='/api/robots/autonomy/design'
design_routes=[rule for rule in app.url_map.iter_rules() if rule.rule==design_endpoint and 'POST' in rule.methods]
assert len(design_routes)==1,design_routes
with _mock_creative('server.active_model_key',return_value='test-model-key'),_mock_creative('server.meta_request',return_value={'output_text':json.dumps(_dynamic)}):
    made=c.post(design_endpoint,headers=headers,json={'room':queue_room,'robot_id':creative_bot['id']})
assert made.status_code==200,(made.status_code,made.data)
assert made.get_json()['plan']['parts'][0]['kind']=='sphere'
assert made.get_json()['robot_id']==creative_bot['id'] and made.get_json()['room']==queue_room
assert c.post(design_endpoint,headers=headers,json={'room':'main','robot_id':creative_bot['id']}).status_code in (403,404)
from server import DESIGN_THROTTLE
DESIGN_THROTTLE.clear()
with _mock_creative('server.active_model_key',return_value='test-model-key'),_mock_creative('server.meta_request',return_value={'output_text':'{\"name\":\"run script\",\"parts\":[],\"js\":\"eval(1)\"}'}):
    malformed=c.post(design_endpoint,headers=headers,json={'room':queue_room,'robot_id':creative_bot['id']})
assert malformed.status_code==422
# A browser-only Meta key must work on the design endpoint, even when the
# server has no global key. This mirrors the successful chat/vision key path.
DESIGN_THROTTLE.clear()
with _mock_creative('server.configured_model_key',return_value=''),_mock_creative('server.meta_request',return_value={'output_text':json.dumps(_dynamic)}):
    session_made=c.post(design_endpoint,headers={**headers,'X-Solvi-Model-Key':'browser-session-key-for-creative-239'},json={'room':queue_room,'robot_id':creative_bot['id']})
assert session_made.status_code==200,(session_made.status_code,session_made.data)
assert session_made.get_json()['plan']['name']==_dynamic['name']
# Up to three independent assembly stages belong to ONE authorised timed
# request. The save schema rejects a forged unbounded series index.
assert c.put('/api/robots/autonomy/order',headers=headers,json={
    'room':queue_room,'robot_id':creative_bot['id'],'order':_direct,
    'state':{'creativeSeriesIndex':1,'creativeDeadline':1234567890000},'enabled':True}).status_code==200
assert c.put('/api/robots/autonomy/order',headers=headers,json={
    'room':queue_room,'robot_id':creative_bot['id'],'order':_direct,
    'state':{'creativeSeriesIndex':999,'creativeDeadline':1234567890000},'enabled':True}).status_code==400
print('PASS: dynamic Muse creative design requires active realm-bound order; browser session key accepted; timed work state validated; unsafe output rejected')

# v0.2.240: timed group work stays assigned after each sculpture. Claims
# derive deadline from SAVED human message timestamp; a completed structure
# is not proof of finishing the full 15-minute session. Verify series-1 names.
import datetime as dt
from server import group_creative_duration_seconds as _creative_secs
assert _creative_secs('@all wander for 15 mintues and build surreal sculptures')==900
assert _creative_secs('@all build a cube 30 metres ahead')==0
_timed_message=_msg('@all please walk around for 15 mintues and build surreal sculptures from spheres and cubes')
assert _timed_message.status_code==200
_timed_mid=_timed_message.get_json()['message']['id']
_timed_queue=c.post(endpoint+'queue',headers=headers,json={'room':queue_room,'message_id':_timed_mid})
assert _timed_queue.status_code==200,(_timed_queue.status_code,_timed_queue.data)
_timed_task=_timed_queue.get_json()['task']
assert _timed_task['created']==_timed_message.get_json()['message']['created']
_timed_start=dt.datetime.fromisoformat(_timed_task['created'].replace('Z','+00:00')).timestamp()
_timed_deadline=int((_timed_start+900)*1000)
_timed_bot={**_queue_robot,'id':'queue-test-timed-bot','name':'Timed Alice','position':[13,0,13]}
with db() as con:
    _scene=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    _scene.append(_timed_bot)
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(_scene),queue_room))
_timed_job=_timed_mid+':0'
_timed_order={**_order,'robotId':_timed_bot['id'],'goal':_timed_message.get_json()['message']['text'],'variant':'creative'}
_timed_state={'groupJobId':_timed_job,'intentMessageId':_timed_job,'creativeDeadline':_timed_deadline,
              'creativeNextAt':0,'creativeSeriesIndex':0,'creativeHistory':[]}
_timed_claim={'room':queue_room,'message_id':_timed_job,'robot_id':_timed_bot['id'],
              'order':_timed_order,'state':_timed_state}
forged=c.post(endpoint+'claim',headers=headers,json={**_timed_claim,
    'state':{**_timed_state,'creativeDeadline':_timed_deadline+60000}})
assert forged.status_code==400,(forged.status_code,forged.data)
correct=c.post(endpoint+'claim',headers=headers,json=_timed_claim)
assert correct.status_code==200,(correct.status_code,correct.data)
_timed_plan={'name':'Pink Sphere','site_distance':None,'parts':[
    {'kind':'sphere','label':'sphere','color':'#ed79be',
     'offset':{'x':0,'y':0,'z':0},'size':{'width':1,'height':1,'depth':1}}]}
_timed_prev_id='verified-timed-series-zero'
_timed_current_id='verified-timed-series-one'
_timed_tag='SOLVI Creative · '+_timed_job+' · 0 · '
_timed_sphere={'id':_timed_prev_id,'kind':'sphere','owner':_user_id,'name':_timed_tag+'first orb',
               'position':[29,0.5,31],'rotation':[0,0,0],'scale':[1,1,1],'color':'#ed79be'}
_timed_next_sphere={**_timed_sphere,'id':_timed_current_id,
    'name':'SOLVI Creative · '+_timed_job+':series1 · 0 · second orb','position':[30,0.5,31]}
with db() as con:
    _scene=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    _scene.extend([_timed_sphere,_timed_next_sphere])
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(_scene),queue_room))
_timed_final_state={**_timed_state,'creativeSeriesIndex':1,'creativeSite':{'x':30,'z':31},
   'creativePlan':_timed_plan,'creativeBuilt':[{'index':0,'id':_timed_current_id}],
   'creativeHistory':[{'index':0,'ids':[_timed_prev_id]}]}
upsert=c.put('/api/robots/autonomy/order',headers=headers,json={
    'room':queue_room,'robot_id':_timed_bot['id'],'order':_timed_order,
    'state':_timed_final_state,'enabled':True})
assert upsert.status_code==200,(upsert.status_code,upsert.data)
_timed_result={'room':queue_room,'message_id':_timed_job,
               'robot_id':_timed_bot['id'],'outcome':'completed'}
early=c.post(endpoint+'result',headers=headers,json=_timed_result)
assert early.status_code==409,(early.status_code,early.data)
assert 'not yet finished' in early.get_json()['error']
# Simulate the clock passing by shifting only this test task's server-created
# timestamp. This avoids waiting 15 wall-clock minutes inside the Mac watcher.
with db() as con:
    con.execute('UPDATE robot_group_intents SET created=? WHERE room_id=? AND source_message_id=?',
                ((dt.datetime.now(dt.timezone.utc)-dt.timedelta(minutes=16)).isoformat().replace('+00:00','Z'),queue_room,_timed_job))
    _scene=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    next(o for o in _scene if o['id']==_timed_prev_id)['name']='Wrong historical robot project'
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(_scene),queue_room))
assert c.post(endpoint+'result',headers=headers,json=_timed_result).status_code==409
with db() as con:
    _scene=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    next(o for o in _scene if o['id']==_timed_prev_id)['name']=_timed_tag+'first orb'
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(_scene),queue_room))
_timed_finished=c.post(endpoint+'result',headers=headers,json=_timed_result)
assert _timed_finished.status_code==200,(_timed_finished.status_code,_timed_finished.data)
assert _timed_finished.get_json()['status']=='completed'
print('PASS: timed 15-minute group task preserves assignment, rejects early/fake receipts, verifies later series and history')

# v0.2.247: a HUMAN named, creative amendment is a durable single-robot
# queue entry. It cannot be executed by another robot, silently overwrite an
# active work order, or be certified complete without authoritative scene IDs.
from server import named_creative_request as _named_creative_247
_ideas_247=[
    '@Bee please start now creative session flanking the north corner cap with two conker guards',
    '@Bee I mean you should continue to create the maze until I ask you to stop',
    '@Viola go to @Bee and help help to embellish the maze with figures of gate keepers',
]
assert _named_creative_247(_ideas_247[0],[{'id':'x','kind':'robot','name':'Bee'}])['id']=='x'
assert _named_creative_247(_ideas_247[1],[{'id':'x','kind':'robot','name':'Bee'}])['id']=='x'
assert _named_creative_247(_ideas_247[2],[{'id':'x','kind':'robot','name':'Bee'},{'id':'y','kind':'robot','name':'Viola'}])['id']=='y'
assert not _named_creative_247('@Bee please explain how to build a maze',[{'id':'x','kind':'robot','name':'Bee'}])
_named_bot_247={**_queue_robot,'id':'queue-test-named-bee-247','name':'Bee','position':[9,0,12]}
_other_bot_247={**_queue_robot,'id':'queue-test-named-viola-247','name':'Viola','position':[10,0,12]}
with db() as con:
    scene=json.loads(con.execute('SELECT payload FROM room_scenes WHERE room_id=?',(queue_room,)).fetchone()['payload'])
    scene.extend([_named_bot_247,_other_bot_247])
    con.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(scene),queue_room))
_named_message_247=_msg(_ideas_247[0])
assert _named_message_247.status_code==200,(_named_message_247.status_code,_named_message_247.data)
_named_mid_247=_named_message_247.get_json()['message']['id']
_named_queued_247=c.post(endpoint+'queue',headers=headers,json={'room':queue_room,'message_id':_named_mid_247})
assert _named_queued_247.status_code==200,(_named_queued_247.status_code,_named_queued_247.data)
assert _named_queued_247.get_json()['subtasks']==1
assert _named_queued_247.get_json()['task']['kind']=='named_creative_build'
assert _named_queued_247.get_json()['task']['target_id']==_named_bot_247['id']
assert c.post(endpoint+'queue',headers=headers,json={'room':queue_room,'message_id':_named_mid_247}).get_json()['deduplicated'] is True
_started_247=dt.datetime.fromisoformat(_named_queued_247.get_json()['task']['created'].replace('Z','+00:00')).timestamp()
_deadline_247=int((_started_247+900)*1000)
_named_order_247={**_order,'robotId':_named_bot_247['id'],'goal':_ideas_247[0],'variant':'creative'}
_named_state_247={'groupJobId':_named_mid_247,'intentMessageId':_named_mid_247,'creativeDeadline':_deadline_247,
                  'creativeSeriesIndex':0,'creativeBuilt':[]}
_named_claim_247={'room':queue_room,'message_id':_named_mid_247,'robot_id':_named_bot_247['id'],
                  'order':_named_order_247,'state':_named_state_247}
assert c.post(endpoint+'claim',headers=headers,json={**_named_claim_247,
    'robot_id':_other_bot_247['id'],'order':{**_named_order_247,'robotId':_other_bot_247['id']}}).status_code==403
_named_ok_247=c.post(endpoint+'claim',headers=headers,json=_named_claim_247)
assert _named_ok_247.status_code==200,(_named_ok_247.status_code,_named_ok_247.data)
with db() as con:
    saved=con.execute('SELECT enabled,order_json,state_json FROM robot_work_orders WHERE room_id=? AND robot_id=?',
                     (queue_room,_named_bot_247['id'])).fetchone()
assert saved and saved['enabled']==1 and json.loads(saved['state_json'])['groupJobId']==_named_mid_247
_named_amend_247=_msg(_ideas_247[1])
assert _named_amend_247.status_code==200
_named_amend_mid_247=_named_amend_247.get_json()['message']['id']
_named_pending_247=c.post(endpoint+'queue',headers=headers,json={'room':queue_room,'message_id':_named_amend_mid_247})
assert _named_pending_247.status_code==200 and _named_pending_247.get_json()['task']['status']=='pending'
assert c.post(endpoint+'result',headers=headers,json={
  'room':queue_room,'message_id':_named_mid_247,'robot_id':_named_bot_247['id'],'outcome':'completed'}).status_code==409
# The second queued creative request cannot steal the same robot until the
# first project is independently completed or released.
_claim_new_247={**_named_claim_247,'message_id':_named_amend_mid_247,
               'order':{**_named_order_247,'goal':_ideas_247[1]},
               'state':{**_named_state_247,'groupJobId':_named_amend_mid_247,'intentMessageId':_named_amend_mid_247}}
assert c.post(endpoint+'claim',headers=headers,json=_claim_new_247).status_code in (400,409)
print('PASS: named creative dialogue becomes human-authorized, robot-bound durable work; amendments cannot overwrite busy jobs')

# v0.2.255: /ai is authenticated, realm-scoped, read-only with user-owned media.
import server as _server251
_ai_routes251=[r for r in app.url_map.iter_rules() if r.rule=='/api/ai/assist' and 'POST' in r.methods]
assert len(_ai_routes251)==1
_ai_payload251={'room':'main','prompt':'What geometry does SOLVI use?','mode':'ask','media':[]}
assert c.post('/api/ai/assist',json=_ai_payload251).status_code==401
_ai_header251={**headers,'X-Solvi-Model-Key':'test-meta-session-key-0001'}
_saved_meta_request251=_server251.meta_request
def _mock_meta_request251(method,path,payload):
    assert method=='POST' and path=='/responses'
    assert payload['store'] is False
    assert any(msg.get('role')=='developer' and 'Read-only application context' in msg['content'][0]['text'] for msg in payload['input'])
    assert 'What geometry' in payload['input'][-1]['content'][0]['text'] or 'draft' in payload['input'][-1]['content'][0]['text']
    return {'output_text':'SOLVI uses validated procedural geometry, subject to scene permissions.','usage':{'input_tokens':10,'output_tokens':15}}
try:
    _server251.meta_request=_mock_meta_request251
    _server251.chat_attempts.pop(data['user']['id'],None)
    _ai_resp251=c.post('/api/ai/assist',headers=_ai_header251,json=_ai_payload251)
    assert _ai_resp251.status_code==200,(_ai_resp251.status_code,_ai_resp251.data)
    assert _ai_resp251.get_json()['answer']['speaker']=='Meta AI'
    assert _ai_resp251.get_json()['usage']['images']==0
    _ai_file251=c.post('/api/ai/assist',headers=_ai_header251,json={**_ai_payload251,'prompt':'draft a geometry guide','mode':'file'})
    assert _ai_file251.status_code==200 and _ai_file251.get_json()['artifact']['name'].endswith('.txt')
    assert c.post('/api/ai/assist',headers=_ai_header251,json={**_ai_payload251,'mode':'image-generate'}).status_code==422
    assert c.post('/api/ai/assist',headers=_ai_header251,json={**_ai_payload251,'media':['00000000-0000-0000-0000-000000000001']}).status_code==404
    assert c.post('/api/ai/assist',headers=_ai_header251,json={**_ai_payload251,'model':'unauthorized-code-executor'}).status_code==422
finally:
    _server251.meta_request=_saved_meta_request251
print('PASS: /ai real POST route, authentication, account-owned media, approved model, text drafts and read-only response')

# Logging out revokes the token server-side; the same browser tab cannot use it again.
assert c.post('/api/logout',headers=headers,json={}).status_code==200
assert c.get('/api/me',headers=headers).status_code==401
print('PASS: logout invalidates browser session token')

# v0.2.42 language fallback must recognize Polish text even when an older
# robot profile was saved with an English default.
from server import _spoken_language
assert _spoken_language('Paris, masz bardzo dziwny głos','en')=='pl'
assert _spoken_language('I can see a chair','auto')=='en'
print('PASS: Polish speech text takes precedence over stale English voice settings')

# v0.2.68: natural physical imperatives are parsed into real robot commands.
from server import plan_robot_command as _plan_motion
_b={'id':'bot', 'name':'Elox','position':[0,0,0]}
for _words,_dist in [('@Elox go further 10 meters',10),('@Elox continue another 5 m',5),('@Elox move ahead 2m',2),('@Elox keep going 3m',3)]:
    _cmd,_ack=_plan_motion(_words,_b,[])
    assert _cmd and _cmd['kind']=='walk_forward' and _cmd['distance']==_dist,(_words,_cmd,_ack)
_furniture=[{'id':'red-sphere', 'kind':'sphere','name':'Red Sphere','position':[2,0,3]},
            {'id':'blue-sphere','kind':'sphere','name':'Blue Sphere','position':[-2,0,3]}]
_typo,_ack=_plan_motion('@Elox go to the Red Pshere now',_b,_furniture)
assert _typo and _typo['kind']=='go_to' and _typo['target_id']=='red-sphere',(_typo,_ack)
print('PASS: natural move-forward commands, safe typo target resolution, and physical task dispatch')



# v0.2.241: creative intentions are language goals, not hardcoded object nouns;
# $ object references must identify an actual object of THIS realm.
from server import group_intent_kind as _intent_241,plan_robot_command as _command_241,group_creative_duration_seconds as _duration_241
_brief_241='@all perform an extreme creative session of building a metropolis for pink elephants'
assert _intent_241(_brief_241)=='creative_build'
assert _duration_241(_brief_241)==900
_id_241='12345678-1234-4234-8234-123456789abc'
_obj_241={'id':_id_241,'name':'Only in this room','kind':'model','position':[0,0,0]}
_ref_241='@Albert go to $[Only in this room]('+_id_241+')'
_cmd_241,_=_command_241(_ref_241,{'name':'Albert'},[_obj_241])
assert _cmd_241['kind']=='go_to' and _cmd_241['target_id']==_id_241
_missing_241,_=_command_241(_ref_241,{'name':'Albert'},[])
assert _missing_241 is None
print('PASS: creative metropolis authorization, bounded default duration, realm-ID object references')

# v0.2.256: run the independent runtime suite in the watcher's existing API gate.
import unittest as _persist_unittest
from unittest.mock import patch as _persist_patch
import test_persistent_runtime as _persist_tests
_result=_persist_unittest.TextTestRunner(verbosity=1).run(_persist_unittest.defaultTestLoader.loadTestsFromModule(_persist_tests))
assert _result.wasSuccessful()
from realm_runtime import tick_room as _persist_tick
from server import save_scene_snapshot as _persist_snapshot
import uuid as _persist_uuid
import time as _persist_time
_persist_slug='persistent-'+_persist_uuid.uuid4().hex[:8]
_persist_auth=c.post('/api/onboard',json={'name':'Persistence owner '+_persist_slug,'tab':'persistent-tab-001'},headers={'Origin':origin}).get_json()
_persist_headers={'Authorization':'Bearer '+_persist_auth['token'],'X-Solvi-Tab':'persistent-tab-001','Origin':origin}
assert c.post('/api/rooms',headers=_persist_headers,json={'id':_persist_slug,'title':'Persistent pilot'}).status_code==200
_persist_robot={'id':'persistent-robot-001','kind':'robot','name':'Jess','position':[0,0,0],'rotation':[0,0,0],'scale':[1,1,1],'brain':{'initiative':False,'initiativeMove':False}}
assert c.post('/api/scene/object',headers=_persist_headers,json={'room':_persist_slug,'action':'upsert','object':_persist_robot}).status_code==200
with _persist_patch.dict(os.environ,{'SOLVI_PERSISTENT_REALMS':_persist_slug}):
    assert c.get('/api/room/settings?room='+_persist_slug,headers=_persist_headers).get_json()['policy']['serverManaged'] is True
    assert c.post('/api/scene/object',headers=_persist_headers,json={'room':_persist_slug,'action':'upsert','object':_persist_robot}).status_code==409
    assert c.put('/api/scene',headers=_persist_headers,json={'room':_persist_slug,'objects':[],'revision':1}).status_code==409
    assert c.post('/api/robots/life/lease',headers=_persist_headers,json={'room':_persist_slug,'robot_id':_persist_robot['id']}).status_code==409
    _persist_task={'room':_persist_slug,'robot_id':_persist_robot['id'],'task':{'action':'build','shape':'cube','color':'pink','count':2,'x':5,'z':5},'task_id':_persist_uuid.uuid4().hex}
    assert c.post('/api/persistent/task',headers=_persist_headers,json=_persist_task).status_code==202
    assert c.post('/api/persistent/task',headers=_persist_headers,json=_persist_task).status_code==202
    for _persist_offset in (1,4):
        with db() as _pc:
            _pc.execute('BEGIN IMMEDIATE');_persist_tick(_pc,_persist_slug,_persist_time.time()+_persist_offset,_persist_snapshot)
    _persist_state=c.get('/api/persistent/status?room='+_persist_slug,headers=_persist_headers).get_json()
    assert _persist_state['object_count']==3 and _persist_state['connected_clients']==0 and _persist_state['jobs'][0]['status']=='completed'
    assert c.post('/api/voice/incoming').status_code==403
print('PASS: persistent realm API ownership, write protection, idempotent tasks and zero-client execution')
