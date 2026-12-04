import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('managed realm observer, guard and revision reconciliation',()=>{
 assert.match(read('index.html'),/id="persistentRealmStatus" hidden role="status"/);
 assert.match(read('js/editor.js'),/if\(policy\.serverManaged\)return false/);
 assert.match(read('js/studio.js'),/canRun:\(\)=>!window\.solviRoomPolicy\?\.serverManaged/);
 assert.match(read('js/studio.js'),/persistent-status-reconcile/);
 assert.match(read('backend/server.py'),/def protect_persistent_realms\(\)/);
 assert.match(read('backend/server.py'),/persistent_presence_count/);
});
test('runtime and voice files are deployed by the installer and voice WS upgrades',()=>{
 const installer=read('backend/install-ubuntu.sh');
 const modules = installer.match(/^BACKEND_PY_MODULES=\(([^)]*)\)/m);
 assert.ok(modules, 'Installer must declare BACKEND_PY_MODULES');
 const installed = modules[1].trim().split(/\s+/);
 for (const required of ['creative_design.py', 'realm_archives.py', 'prune_removed_avatars.py', 'scene_recovery.py', 'robot_character.py', 'robot-character-schema.json', 'robot-character-policy.json', 'realm_runtime.py', 'voice_bridge.py']) {
  assert.ok(installed.includes(required), `Missing backend module: ${required}`);
 }
 assert.equal(new Set(installed).size, installed.length, 'Duplicate backend modules');
 assert.match(installer,/location = \/ws\/voice \{/);
 assert.match(read('backend/voice_bridge.py'),/ConversationRelay/);
 assert.match(read('backend/server.py'),/_persistent_runtime\.start\(\)/);
});
