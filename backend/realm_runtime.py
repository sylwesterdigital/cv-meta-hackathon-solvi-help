"""Opt-in headless realm runtime. No browser, renderer or AI credentials required.
All committed task progress and scene changes share one SQLite transaction.
Flat arena only for movement/construction; structured surveys work in any realm.
"""
import json, math, os, re, threading, time, uuid, queue
from contextlib import contextmanager

COLORS={'red':'#ef4444','orange':'#f97316','yellow':'#eab308','green':'#22c55e','blue':'#3b82f6','purple':'#a855f7','pink':'#ec4899','white':'#f8fafc'}
MAX_SCENE=512
TERMINAL=('completed','blocked','cancelled')

def managed_rooms():
    return {v.strip() for v in os.getenv('SOLVI_PERSISTENT_REALMS','').split(',') if re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,39}',v.strip()) and v.strip()!='main'}

def schema(con):
    con.executescript('''
    CREATE TABLE IF NOT EXISTS persistent_jobs(
      id TEXT PRIMARY KEY, room_id TEXT NOT NULL, robot_id TEXT NOT NULL,
      owner_id TEXT NOT NULL, source TEXT NOT NULL, spec TEXT NOT NULL,
      status TEXT NOT NULL, progress INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
      detail TEXT NOT NULL DEFAULT '', created REAL NOT NULL, updated REAL NOT NULL, due REAL NOT NULL);
    CREATE INDEX IF NOT EXISTS persistent_job_queue ON persistent_jobs(room_id,status,due,created);
    CREATE TABLE IF NOT EXISTS persistent_robot_state(
      room_id TEXT NOT NULL, robot_id TEXT NOT NULL, activity TEXT NOT NULL,
      detail TEXT NOT NULL, updated REAL NOT NULL, next_idle REAL NOT NULL,
      paused INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(room_id,robot_id));
    CREATE TABLE IF NOT EXISTS persistent_realm_state(
      room_id TEXT PRIMARY KEY, heartbeat REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS voice_tickets(
      token_hash TEXT PRIMARY KEY, call_sid TEXT NOT NULL, room_id TEXT NOT NULL, expires REAL NOT NULL);
    ''')

def compact(value): return json.dumps(value,separators=(',',':'),allow_nan=False)
def finite(v): return type(v) in (int,float) and math.isfinite(v)
def vec(v): return isinstance(v,list) and len(v)==3 and all(finite(x) for x in v)

def validate_spec(value):
    if not isinstance(value,dict): raise ValueError('Task must be an object')
    action=value.get('action')
    if action=='survey': return {'action':'survey'}
    if action not in ('move','build'): raise ValueError('Supported tasks: survey, move, build')
    x,z=value.get('x'),value.get('z')
    if not all(finite(v) and -15<=v<=15 for v in (x,z)): raise ValueError('Coordinates must be between -15 and 15 metres')
    result={'action':action,'x':round(x,2),'z':round(z,2)}
    if action=='build':
        count=value.get('count');shape=value.get('shape');color=value.get('color')
        if type(count) is not int or not 1<=count<=8: raise ValueError('Build between one and eight objects')
        if shape not in ('cube','sphere','cylinder') or color not in COLORS: raise ValueError('Choose a supported shape and colour')
        if x+3*(count-1)>15: raise ValueError('The line of objects would leave the flat arena')
        result.update(count=count,shape=shape,color=color)
    return result

def realm(con,rid):
    row=con.execute('SELECT r.owner_id,s.revision,s.payload FROM rooms r JOIN room_scenes s ON s.room_id=r.id WHERE r.id=?',(rid,)).fetchone()
    if not row or not row['owner_id']: raise ValueError('Realm must exist and have an owner')
    return row,json.loads(row['payload'])

def owned_robots(row,items):
    return [o for o in items if o.get('kind')=='robot' and o.get('owner')==row['owner_id'] and isinstance(o.get('id'),str)]

def robot_for(row,items,rid):
    robot=next((o for o in owned_robots(row,items) if o['id']==rid),None)
    if not robot: raise ValueError('Robot is missing or not owned by the realm owner')
    return robot

def bounds(o):
    """Deliberately conservative planar bounding circles; refuse unknown geometry."""
    if o.get('kind')=='light': return None
    if o.get('transformLocked') and o.get('kind')=='robot':raise ValueError('Robot transform is locked')
    p=o.get('position');s=o.get('scale');g=o.get('primitive') or {};k=o.get('kind')
    if not vec(p) or not vec(s) or not isinstance(g,dict) or not vec(o.get('rotation')) or o.get('storage') or o.get('seating'):
        raise ValueError('Arena contains an unsupported transform, storage or seating state')
    if k=='robot': r=1.0*max(abs(v) for v in s)
    elif k=='cube': r=math.sqrt(sum((float(g.get(n,1))*abs(s[i])/2)**2 for i,n in enumerate(('width','height','depth'))))
    elif k=='sphere': r=float(g.get('radius',.55))*max(abs(v) for v in s)
    elif k=='cylinder': r=math.hypot(max(float(g.get('radiusTop',.4)),float(g.get('radiusBottom',.4)))*max(abs(s[0]),abs(s[2])),float(g.get('height',1.2))*abs(s[1])/2)
    else: raise ValueError('Movement/building requires a flat primitive-only arena; complex objects need the browser physics runtime')
    if not finite(r) or r<=0: raise ValueError('Unsupported object bounds')
    return p[0],p[2],r

def clear_segment(items,ignore,start,end,radius):
    ax,az=start;bx,bz=end;dx,dz=bx-ax,bz-az;den=dx*dx+dz*dz
    for o in items:
        if o.get('id')==ignore: continue
        b=bounds(o)
        if b is None: continue
        x,z,r=b;t=max(0,min(1,((x-ax)*dx+(z-az)*dz)/den)) if den else 0
        if math.hypot(x-ax-t*dx,z-az-t*dz)<radius+r+.15:return False
    return True

def survey(items,robot):
    kinds={}
    for o in items:
        k=str(o.get('kind','unknown'));kinds[k]=kinds.get(k,0)+1
    counts=', '.join(f'{v} {k}' for k,v in sorted(kinds.items())) or 'empty realm'
    return f"{robot.get('name','Robot')} inspected saved scene data: {len(items)} objects ({counts}). No camera or physical observation was performed."

def record_state(con,room,robot,activity,detail,stamp,next_idle=None):
    con.execute('''INSERT INTO persistent_robot_state(room_id,robot_id,activity,detail,updated,next_idle) VALUES(?,?,?,?,?,?)
      ON CONFLICT(room_id,robot_id) DO UPDATE SET activity=excluded.activity,detail=excluded.detail,updated=excluded.updated,next_idle=excluded.next_idle''',
      (room,robot,activity,detail[:500],stamp,next_idle if next_idle is not None else stamp+30))

def queue_job(con,room,robot_id,spec,source='operator',job_id=None,stamp=None):
    stamp=time.time() if stamp is None else stamp;spec=validate_spec(spec);job_id=job_id or uuid.uuid4().hex
    old=con.execute('SELECT * FROM persistent_jobs WHERE id=?',(job_id,)).fetchone()
    if old:
        if old['room_id']!=room or old['robot_id']!=robot_id or old['spec']!=compact(spec):raise ValueError('Task id already used')
        return dict(old)
    row,items=realm(con,room);robot_for(row,items,robot_id)
    if con.execute("SELECT COUNT(*) FROM persistent_jobs WHERE room_id=? AND status IN ('queued','running')",(room,)).fetchone()[0]>=16:raise ValueError('Realm task queue is full')
    if source=='telephone' and con.execute("SELECT COUNT(*) FROM persistent_jobs WHERE room_id=? AND source='telephone' AND created>?",(room,stamp-86400)).fetchone()[0]>=40:raise ValueError('Daily telephone task limit reached')
    total=spec.get('count',1)
    con.execute('INSERT INTO persistent_jobs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',(job_id,room,robot_id,row['owner_id'],source,compact(spec),'queued',0,total,'Waiting to execute',stamp,stamp,stamp))
    # New explicit task resumes a previously paused robot.
    if source!='idle':con.execute('UPDATE persistent_robot_state SET paused=0 WHERE room_id=? AND robot_id=?',(room,robot_id))
    return dict(con.execute('SELECT * FROM persistent_jobs WHERE id=?',(job_id,)).fetchone())

def cancel(con,room,robot_id,stamp=None):
    stamp=time.time() if stamp is None else stamp;row,items=realm(con,room);robot_for(row,items,robot_id)
    con.execute("UPDATE persistent_jobs SET status='cancelled',detail='Stopped by operator; committed objects retained',updated=? WHERE room_id=? AND robot_id=? AND status IN ('queued','running')",(stamp,room,robot_id))
    record_state(con,room,robot_id,'paused','Stopped by operator',stamp)
    con.execute('UPDATE persistent_robot_state SET paused=1 WHERE room_id=? AND robot_id=?',(room,robot_id))

def create_shape(job,robot,spec,index):
    k=spec['shape'];p={'cube':{'width':1,'height':1,'depth':1},'sphere':{'radius':.5},'cylinder':{'radiusTop':.4,'radiusBottom':.4,'height':1}}[k]
    return {'id':f"persist-{job['id']}-{index}",'name':f"{robot.get('name','Robot')} · {spec['color']} {k} {index+1}", 'kind':k,
      'position':[spec['x']+3*index,.5,spec['z']],'rotation':[0,0,0],'scale':[1,1,1], 'primitive':p,'color':COLORS[spec['color']], 'texture':'none','owner':job['owner_id'],'transformLocked':False}

def tick_room(con,rid,stamp,snapshot):
    """One atomic tick; no network or inference inside the transaction."""
    row,items=realm(con,rid)
    con.execute('INSERT INTO persistent_realm_state VALUES(?,?) ON CONFLICT(room_id) DO UPDATE SET heartbeat=excluded.heartbeat',(rid,stamp))
    active=con.execute("SELECT * FROM persistent_jobs WHERE room_id=? AND status IN ('queued','running') ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END,created,id",(rid,)).fetchall()
    busy=set(j['robot_id'] for j in active);seen=set();deltas=[];revision=row['revision']
    for j in active:
        if j['robot_id'] in seen:continue
        seen.add(j['robot_id'])
        if j['due']>stamp:continue
        status='running';progress=j['progress'];changed=None
        try:
            robot=robot_for(row,items,j['robot_id']);spec=validate_spec(json.loads(j['spec']))
            if j['owner_id']!=row['owner_id']:raise ValueError('Realm ownership changed')
            action=spec['action']
            if action=='survey':detail=survey(items,robot);progress=1;status='completed'
            elif action=='move':
                if not vec(robot.get('position')) or abs(robot['position'][1])>.1 or robot.get('seating') or robot.get('transformLocked'):raise ValueError('Robot is not standing on the flat ground plane')
                if not vec(robot.get('rotation')):raise ValueError('Robot rotation is invalid')
                x,y,z=robot['position'];tx,tz=spec['x'],spec['z'];dx,dz=tx-x,tz-z;dist=math.hypot(dx,dz)
                if abs(x)>15 or abs(z)>15:raise ValueError('Robot is outside the flat arena')
                if dist<.01:status='completed';progress=1;detail=f'Arrived at ({tx}, {tz})'
                else:
                    f=min(1,.8/dist);target=(x+dx*f,z+dz*f)
                    if not clear_segment(items,robot['id'],(x,z),target,bounds(robot)[2]):raise ValueError('Route blocked; no movement committed')
                    changed={**robot,'position':[round(target[0],4),y,round(target[1],4)],'rotation':[0,round(math.atan2(dx,dz),4),0]}
                    if f==1:status='completed';progress=1
                    detail=f"{'Arrived' if f==1 else 'Moving'} at ({target[0]:.1f}, {target[1]:.1f})"
            else:
                if len(items)>=MAX_SCENE:raise ValueError('Realm object capacity reached')
                changed=create_shape(j,robot,spec,progress);point=(changed['position'][0],changed['position'][2]);radius=bounds(changed)[2]
                if not clear_segment(items,None,point,point,radius):raise ValueError('Construction site occupied; no new object committed')
                progress+=1;status='completed' if progress==j['total'] else 'running';detail=f"Built {progress} of {j['total']} {spec['color']} {spec['shape']} objects"
        except (ValueError,TypeError,KeyError,OverflowError) as exc:
            status='blocked';detail=str(exc)[:300];changed=None;progress=j['progress']
        if changed is not None:
            snapshot(con,rid,revision,compact(items),'upsert')
            index=next((i for i,o in enumerate(items) if o.get('id')==changed['id']),None)
            if index is None:items.append(changed)
            else:items[index]=changed
            revision+=1
            con.execute('UPDATE room_scenes SET revision=?,payload=? WHERE room_id=?',(revision,compact(items),rid))
            deltas.append({'type':'scene-changed','room':rid,'revision':revision,'by':'persistent-runtime','action':'upsert','id':changed['id'],'object':changed})
        con.execute('UPDATE persistent_jobs SET status=?,progress=?,detail=?,updated=?,due=? WHERE id=?',(status,progress,detail,stamp,stamp+2,j['id']))
        record_state(con,rid,j['robot_id'],status,detail,stamp)
        if status in TERMINAL:
            con.execute('INSERT INTO robot_memories(id,room_id,robot_id,event,created) VALUES(?,?,?,?,?)',(uuid.uuid4().hex,rid,j['robot_id'],f'Server-verified {status}: {detail}',time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime(stamp))))
    # Autonomous life, independent of browser clients. Bounded deterministic
    # scene inspection, and optional ground movement; no background LLM spend.
    for robot in owned_robots(row,items):
        brain=robot.get('brain') or {};robot_id=robot['id']
        if not isinstance(brain,dict) or not (brain.get('initiative') is True or brain.get('initiativeMove') is True) or robot_id in busy:continue
        previous=con.execute('SELECT * FROM persistent_robot_state WHERE room_id=? AND robot_id=?',(rid,robot_id)).fetchone()
        if previous and (previous['paused'] or previous['next_idle']>stamp):continue
        detail=survey(items,robot)
        record_state(con,rid,robot_id,'surveying',detail,stamp,stamp+30)
        if brain.get('initiativeMove') is True and not robot.get('transformLocked') and vec(robot.get('position')) and abs(robot['position'][1])<=.1 and not robot.get('seating'):
            x,_,z=robot['position']
            for dx,dz in ((3,0),(0,3),(-3,0),(0,-3)):
                tx,tz=x+dx,z+dz
                try:
                    if abs(tx)<=14 and abs(tz)<=14 and clear_segment(items,robot_id,(x,z),(tx,tz),bounds(robot)[2]):
                        queue_job(con,rid,robot_id,{'action':'move','x':tx,'z':tz},'idle',stamp=stamp);break
                except (ValueError,TypeError,OverflowError):break
    # Bound runtime-only memory; never prune previous browser or human memory.
    for bot in owned_robots(row,items):
        con.execute("DELETE FROM robot_memories WHERE id IN (SELECT id FROM robot_memories WHERE room_id=? AND robot_id=? AND event LIKE 'Server-verified %' ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 250)",(rid,bot['id']))
    # Bound historical tasks; keep last 250 terminal receipts per realm.
    con.execute("DELETE FROM persistent_jobs WHERE id IN (SELECT id FROM persistent_jobs WHERE room_id=? AND status IN ('completed','blocked','cancelled') AND created<? ORDER BY updated DESC LIMIT -1 OFFSET 250)",(rid,stamp-86400))
    return deltas

def status(con,rid):
    row,items=realm(con,rid);beat=con.execute('SELECT heartbeat FROM persistent_realm_state WHERE room_id=?',(rid,)).fetchone()
    states={r['robot_id']:dict(r) for r in con.execute('SELECT * FROM persistent_robot_state WHERE room_id=?',(rid,))}
    jobs=[{**dict(j),'spec':json.loads(j['spec'])} for j in con.execute('SELECT * FROM persistent_jobs WHERE room_id=? ORDER BY created DESC LIMIT 24',(rid,))]
    return {'room':rid,'revision':row['revision'],'object_count':len(items),'heartbeat':beat['heartbeat'] if beat else None,
        'robots':[{'id':o['id'],'name':o.get('name','Robot'),'position':o.get('position'),'brain':{k:(o.get('brain') or {}).get(k,'') for k in ('personality','initiative','initiativeMove')},'activity':states.get(o['id'],{})} for o in owned_robots(row,items)],'jobs':jobs}

class Runtime:
    def __init__(self,db,snapshot,publish,log):
        self.db=db;self.snapshot=snapshot;self.publish=publish;self.log=log;self.outbox=queue.Queue(maxsize=128)
    def tick(self):
        for rid in sorted(managed_rooms()):
            try:
                with self.db() as con:
                    con.execute('BEGIN IMMEDIATE');deltas=tick_room(con,rid,time.time(),self.snapshot)
                for delta in deltas:
                    try:self.outbox.put_nowait(delta)
                    except queue.Full:self.log('persistent-publish-overflow',room=rid)
            except Exception as exc:self.log('persistent-tick-failed',room=rid,error=type(exc).__name__)
    def start(self):
        if not managed_rooms():return
        def run():
            while True:self.tick();time.sleep(1)
        def deliver():
            while True:
                delta=self.outbox.get()
                try:self.publish(delta,room_id=delta['room'])
                except Exception:self.log('persistent-publish-failed',room=delta['room'])
        threading.Thread(target=deliver,name='persistent-deltas',daemon=True).start()
        threading.Thread(target=run,name='persistent-realms',daemon=True).start()
