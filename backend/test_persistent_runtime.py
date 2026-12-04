"""Standard-library tests; no network, server, Flask, browser or GPU."""
import base64, hashlib, hmac, json, os, sqlite3, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from realm_runtime import schema, queue_job, tick_room, status, cancel, validate_spec, managed_rooms
from voice_bridge import signed, create_ticket, consume_ticket, parse_model, twiml_relay, twiml_gather

def snapshot(con,room,revision,payload,reason):
    con.execute('INSERT INTO snapshots VALUES(?,?,?)',(room,revision,payload))

def robot(identifier='robot-0001',x=0,z=0,initiative=False):
    return {'id':identifier,'name':'Jess' if identifier=='robot-0001' else 'Elox','kind':'robot','owner':'owner','position':[x,0,z],'rotation':[0,0,0],'scale':[1,1,1],'brain':{'initiative':initiative,'initiativeMove':initiative}}

def build(count=3,x=4,z=6):return {'action':'build','shape':'sphere','color':'pink','count':count,'x':x,'z':z}

class TestRuntime(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.file=Path(self.tmp.name)/'test.sqlite';self.connect()
        self.db.executescript('''CREATE TABLE rooms(id TEXT PRIMARY KEY,owner_id TEXT); CREATE TABLE room_scenes(room_id TEXT PRIMARY KEY,revision INTEGER,payload TEXT); CREATE TABLE robot_memories(id TEXT PRIMARY KEY,room_id TEXT,robot_id TEXT,event TEXT,created TEXT); CREATE TABLE snapshots(room TEXT,revision INTEGER,payload TEXT);''')
        schema(self.db)
        for room in ('pilot','other'):
            self.db.execute('INSERT INTO rooms VALUES(?,?)',(room,'owner'));self.db.execute('INSERT INTO room_scenes VALUES(?,0,?)',(room,json.dumps([robot()])))
        self.db.commit()
    def connect(self):self.db=sqlite3.connect(self.file);self.db.row_factory=sqlite3.Row
    def tearDown(self):self.db.close();self.tmp.cleanup()
    def tick(self,t,room='pilot'):
        self.db.execute('BEGIN IMMEDIATE');deltas=tick_room(self.db,room,t,snapshot);self.db.commit();return deltas
    def queue(self,task,source='operator',identifier='job1'):
        j=queue_job(self.db,'pilot','robot-0001',task,source,identifier,stamp=1000);self.db.commit();return j
    def test_zero_clients_restart_and_isolation(self):
        self.queue(build());self.assertEqual(len(self.tick(1000)),1);self.assertEqual(status(self.db,'pilot')['object_count'],2)
        self.db.close();self.connect();self.tick(1002);self.tick(1004);s=status(self.db,'pilot')
        self.assertEqual(s['object_count'],4);self.assertEqual(s['jobs'][0]['status'],'completed');self.assertEqual(s['revision'],3)
        self.assertEqual(status(self.db,'other')['object_count'],1);self.tick(1006);self.assertEqual(status(self.db,'pilot')['revision'],3)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM snapshots').fetchone()[0],3)
    def test_idempotency(self):
        self.queue(build());self.queue(build());self.assertEqual(len(status(self.db,'pilot')['jobs']),1)
        with self.assertRaises(ValueError):self.queue(build(4))
    def test_collision_block(self):
        self.queue(build(x=0,z=0));self.assertEqual(self.tick(1000),[]);s=status(self.db,'pilot');self.assertEqual(s['jobs'][0]['status'],'blocked');self.assertEqual(s['revision'],0)
    def test_pause_preserves_committed_objects(self):
        self.queue(build());self.tick(1000);cancel(self.db,'pilot','robot-0001',1001);self.db.commit();self.tick(1002);s=status(self.db,'pilot')
        self.assertEqual(s['object_count'],2);self.assertEqual(s['jobs'][0]['status'],'cancelled');self.assertEqual(s['robots'][0]['activity']['paused'],1)
    def test_idle_autonomy_without_client(self):
        self.db.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps([robot(initiative=True)]),'pilot'));self.db.commit();self.tick(1000);self.tick(1002)
        self.assertNotEqual(status(self.db,'pilot')['robots'][0]['position'],[0,0,0])
    def test_move_blocked_complex_scene(self):
        objects=[robot(),{'id':'wall0001','kind':'wall','position':[5,0,5],'rotation':[0,0,0],'scale':[1,1,1]}]
        self.db.execute('UPDATE room_scenes SET payload=? WHERE room_id=?',(json.dumps(objects),'pilot'));self.db.commit();self.queue({'action':'move','x':3,'z':0});self.tick(1000)
        self.assertEqual(status(self.db,'pilot')['jobs'][0]['status'],'blocked')
    def test_transaction_rollback(self):
        self.queue(build());self.db.execute('BEGIN IMMEDIATE');tick_room(self.db,'pilot',1000,snapshot);self.db.rollback();s=status(self.db,'pilot');self.assertEqual(s['object_count'],1);self.assertEqual(s['jobs'][0]['progress'],0)
    def test_invalid_task(self):
        for t in ({'action':'exec'},{**build(),'count':True},{**build(),'x':float('nan')},{**build(),'x':14}):
            with self.assertRaises(ValueError):validate_spec(t)
    def test_ticket_single_use(self):
        ticket=create_ticket(self.db,'CA1','pilot');self.assertFalse(consume_ticket(self.db,ticket,'CA2','pilot'));self.assertFalse(consume_ticket(self.db,ticket,'CA1','other'));self.assertTrue(consume_ticket(self.db,ticket,'CA1','pilot'));self.assertFalse(consume_ticket(self.db,ticket,'CA1','pilot'))
    def test_model_plan_not_execution(self):
        s=status(self.db,'pilot');plan=parse_model(json.dumps({**build(),'robot':'Jess','room':'other'}),s);self.assertEqual(plan['robot_id'],'robot-0001');self.assertNotIn('room',plan);self.assertEqual(s['jobs'],[])
        with self.assertRaises(ValueError):parse_model('{"action":"exec"}',s)
    def test_signatures_and_xml(self):
        # Independently compute canonical form for fixture, including ordering.
        expected=base64.b64encode(hmac.new(b'test-secret',b'https://example.test/api/voice/incomingAccountSidAC1CallSidCA1',hashlib.sha1).digest()).decode()
        self.assertTrue(signed('test-secret','https://example.test/api/voice/incoming',{'CallSid':['CA1'],'AccountSid':['AC1']},expected));self.assertFalse(signed('bad','https://example.test/api/voice/incoming',{'CallSid':['CA1'],'AccountSid':['AC1']},expected))
        c={'origin':'https://example.test','pin':'123456'};self.assertIn('numDigits="6"',twiml_gather(c));self.assertIn('wss://example.test/ws/voice',twiml_relay(c,'ticket'))
    def test_opt_in_not_main(self):
        with patch.dict(os.environ,{'SOLVI_PERSISTENT_REALMS':'main,pilot,other,Invalid!'}):self.assertEqual(managed_rooms(),{'pilot','other'})

if __name__=='__main__':unittest.main(verbosity=2)
